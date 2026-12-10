import { parseSync, type ESTree } from 'rolldown/utils'

/**
 * nitrogen (nightly 137) only knows the `@iOS` and `@Android` decorators. The Windows nitrogen pass rewrites every spec so
 * each class has a single `@Android({ language: 'c++', ... })`: nitrogen then emits plain C++ bindings (no Swift, no
 * Kotlin) whose implementation is a C++ class the Windows target provides or the stub generator writes.
 */

/** How one spec class was rewritten, for the pass's report. */
export interface RewrittenClass {
  name: string
  /** The C++ implementation class, or undefined when the spec allows multiple implementations (an abstract base). */
  implementation?: string
  /** The decorator that replaced the platform decorators. */
  decorator: string
  /** Swift- or Kotlin-only options that don't apply to a C++ implementation, such as `protocolConformances`. */
  dropped?: string[]
}

/** Options nitrogen's C++ decorator takes, kept as written. */
export const CPP_OPTIONS = new Set(['allowMultipleImplementations', 'allowInheritance'])

/** Options that only shape the Swift (`@iOS`) or Kotlin (`@Android`) bridge, dropped for C++. */
export const PLATFORM_ONLY_OPTIONS = new Set(['protocolConformances', 'implementedInterfaces'])

export interface SpecRewrite {
  code: string
  classes: RewrittenClass[]
}

interface Edit {
  start: number
  end: number
  text: string
}

const PLATFORM_DECORATORS = ['iOS', 'Android'] as const
type PlatformDecorator = (typeof PLATFORM_DECORATORS)[number]
const NITRO_CORE = 'nitro-core'

function propertyName(key: ESTree.PropertyKey): string | undefined {
  if (key.type === 'Identifier') return key.name
  if (key.type === 'Literal' && typeof key.value === 'string') return key.value
  return undefined
}

function stringValue(node: ESTree.Expression): string | undefined {
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0]?.value.cooked ?? undefined
  return undefined
}

function classDeclarations(program: ESTree.Program): ESTree.Class[] {
  const classes: ESTree.Class[] = []
  for (const statement of program.body) {
    if (statement.type === 'ClassDeclaration') classes.push(statement)
    else if (
      (statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportDefaultDeclaration') &&
      statement.declaration?.type === 'ClassDeclaration'
    ) {
      classes.push(statement.declaration)
    }
  }
  return classes
}

/** Local names of `iOS` and `Android` imported from nitro-core, and where to add an `Android` import when it's missing. */
function platformImports(program: ESTree.Program): {
  locals: Map<string, PlatformDecorator>
  androidLocal?: string
  firstSpecifier?: number
} {
  const locals = new Map<string, PlatformDecorator>()
  let androidLocal: string | undefined
  let firstSpecifier: number | undefined
  for (const statement of program.body) {
    if (statement.type !== 'ImportDeclaration' || statement.source.value !== NITRO_CORE) continue
    for (const specifier of statement.specifiers) {
      if (specifier.type !== 'ImportSpecifier') continue
      if (firstSpecifier === undefined) firstSpecifier = specifier.start
      const imported = specifier.imported.type === 'Identifier' ? specifier.imported.name : specifier.imported.value
      // `Apple` is nitro-core's other name for `iOS`.
      if (imported === 'iOS' || imported === 'Apple' || imported === 'Android') {
        locals.set(specifier.local.name, imported === 'Apple' ? 'iOS' : imported)
        if (imported === 'Android' && specifier.importKind !== 'type') androidLocal = specifier.local.name
      }
    }
  }
  return { locals: locals, androidLocal: androidLocal, firstSpecifier: firstSpecifier }
}

/** The end of `end`'s run of trailing whitespace, so a removed decorator doesn't leave a blank line. */
function skipWhitespace(source: string, end: number): number {
  let index = end
  while (index < source.length && /\s/.test(source[index] ?? '')) index++
  return index
}

interface DecoratorOptions {
  platform: PlatformDecorator
  className?: string
  /** Every property other than `language` and `implementation`, as written. */
  flags: Map<string, { text: string; value: ESTree.Expression }>
}

function readDecorator(
  decorator: ESTree.Decorator,
  platform: PlatformDecorator,
  source: string,
  where: string,
): DecoratorOptions {
  const call = decorator.expression
  if (call.type !== 'CallExpression' || call.arguments.length !== 1 || call.arguments[0]?.type !== 'ObjectExpression') {
    throw new Error(`${where}: @${platform} must be called with one object literal.`)
  }
  const options: DecoratorOptions = { platform: platform, flags: new Map() }
  for (const property of call.arguments[0].properties) {
    if (property.type !== 'Property' || property.computed || property.kind !== 'init' || property.method) {
      throw new Error(`${where}: @${platform} options must be plain properties.`)
    }
    const name = propertyName(property.key)
    if (name === undefined) throw new Error(`${where}: @${platform} has a property without a plain name.`)
    if (name === 'language') continue
    if (name === 'implementation') {
      if (property.value.type !== 'ObjectExpression') {
        throw new Error(`${where}: @${platform} implementation must be an object literal.`)
      }
      for (const field of property.value.properties) {
        if (field.type === 'Property' && propertyName(field.key) === 'className') {
          const className = stringValue(field.value)
          if (className === undefined) throw new Error(`${where}: @${platform} implementation.className must be a string literal.`)
          options.className = className
        }
      }
      continue
    }
    options.flags.set(name, { text: source.slice(property.value.start, property.value.end), value: property.value })
  }
  return options
}

/** Single-quoted TS string literal. */
function quote(value: string): string {
  return `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`
}

/**
 * Rewrites the `@iOS`/`@Android` decorators of every class in a `.nitro.ts` spec to one C++ `@Android` decorator.
 *
 * - `implementation` keeps the iOS class name (Windows bundles run as iOS), then the Android one, then `Hybrid<Class>`,
 *   with `include: '<cxxLibName>/<className>.hpp>'`.
 * - Specs that allow multiple implementations keep no implementation.
 * - `allowMultipleImplementations` and `allowInheritance` are kept as written; the two platforms must agree on them.
 * - Swift- and Kotlin-only options (`protocolConformances`, `implementedInterfaces`) are dropped, and any other option
 *   is an error, so a new nitrogen option can't be dropped or passed through unnoticed.
 *
 * Works on the parsed AST, so decorators in comments or strings, other decorators, and formatting are left alone.
 */
export function rewriteSpecForWindows(source: string, options: { fileName: string; cxxLibName: string }): SpecRewrite {
  const parsed = parseSync(options.fileName, source, { lang: 'ts', sourceType: 'module' })
  if (parsed.errors.length > 0) {
    throw new Error(`Cannot parse ${options.fileName}: ${parsed.errors.map((error) => error.message).join('; ')}`)
  }
  const program = parsed.program
  const imports = platformImports(program)
  const edits: Edit[] = []
  const classes: RewrittenClass[] = []
  const androidName = imports.androidLocal ?? 'Android'

  for (const declaration of classDeclarations(program)) {
    const className = declaration.id?.name ?? 'default'
    const where = `${options.fileName} ${className}`
    const platformDecorators: { node: ESTree.Decorator; options: DecoratorOptions }[] = []
    for (const decorator of declaration.decorators) {
      const call = decorator.expression
      const callee = call.type === 'CallExpression' ? call.callee : call
      if (callee.type !== 'Identifier') continue
      const platform = imports.locals.get(callee.name)
      if (platform === undefined) continue
      platformDecorators.push({ node: decorator, options: readDecorator(decorator, platform, source, where) })
    }
    if (platformDecorators.length === 0) continue

    const flags = new Map<string, { text: string; value: ESTree.Expression; platform: PlatformDecorator }>()
    const dropped = new Set<string>()
    for (const { options: decoratorOptions } of platformDecorators) {
      for (const [name, flag] of decoratorOptions.flags) {
        if (PLATFORM_ONLY_OPTIONS.has(name)) {
          dropped.add(name)
          continue
        }
        if (CPP_OPTIONS.has(name) === false) {
          throw new Error(
            `${where}: @${decoratorOptions.platform} has the option ${name}, which the Windows pass doesn't know. ` +
            'It must be added to CPP_OPTIONS or PLATFORM_ONLY_OPTIONS in nitro-ui-windows.',
          )
        }
        const existing = flags.get(name)
        if (existing !== undefined && existing.text !== flag.text) {
          throw new Error(
            `${where}: @${existing.platform} sets ${name}: ${existing.text} but @${decoratorOptions.platform} sets ${name}: ${flag.text}. ` +
            'The Windows pass needs both platforms to agree.',
          )
        }
        flags.set(name, { ...flag, platform: decoratorOptions.platform })
      }
    }

    const multiple = flags.get('allowMultipleImplementations')
    const allowsMultiple = multiple?.value.type === 'Literal' && multiple.value.value === true
    const parts = [`language: 'c++'`]
    let implementation: string | undefined
    if (allowsMultiple === false) {
      const byPlatform = (platform: PlatformDecorator) =>
        platformDecorators.find((decorator) => decorator.options.platform === platform)?.options.className
      implementation = byPlatform('iOS') ?? byPlatform('Android') ?? `Hybrid${className}`
      parts.push(`implementation: { className: ${quote(implementation)}, include: ${quote(`<${options.cxxLibName}/${implementation}.hpp>`)} }`)
    }
    for (const [name, flag] of flags) parts.push(`${name}: ${flag.text}`)
    const decorator = `@${androidName}({ ${parts.join(', ')} })`
    classes.push({
      name: className,
      implementation: implementation,
      decorator: decorator,
      ...(dropped.size > 0 ? { dropped: [...dropped].sort() } : {}),
    })

    const sorted = [...platformDecorators].sort((a, b) => a.node.start - b.node.start)
    sorted.forEach(({ node }, index) => {
      if (index === 0) edits.push({ start: node.start, end: node.end, text: decorator })
      else edits.push({ start: node.start, end: skipWhitespace(source, node.end), text: '' })
    })
  }

  if (classes.length > 0 && imports.androidLocal === undefined) {
    if (imports.firstSpecifier !== undefined) {
      edits.push({ start: imports.firstSpecifier, end: imports.firstSpecifier, text: 'Android, ' })
    } else {
      edits.push({ start: 0, end: 0, text: `import { Android } from '${NITRO_CORE}'\n` })
    }
  }

  let code = source
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    code = code.slice(0, edit.start) + edit.text + code.slice(edit.end)
  }
  return { code: code, classes: classes }
}
