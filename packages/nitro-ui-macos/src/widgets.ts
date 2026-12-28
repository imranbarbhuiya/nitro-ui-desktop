import { readFile, realpath, rm } from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { parseAst } from 'rolldown/parseAst'
import { z } from 'zod'
import { displayPath, fileExists, isMissingFile, writeChanged } from '#tooling/files'
import { packageDirectory } from '#tooling/packageDirectory'
import { runQuiet } from '#tooling/run'
import { escapeSwiftString, type ResolvedMacOSConfig } from './config'
import type { DiscoveredMacModule } from './modules'
import { resolutionRoots } from './packageDirectory'
import { widgetBundlerOutput } from './toolOutput'

/** The widget extension's executable target, product, and `.appex` name. */
export const WIDGET_PRODUCT = 'NitroUIWidgets'

const widgetFamilies = ['small', 'medium', 'large', 'extraLarge', 'accessoryCircular', 'accessoryRectangular', 'accessoryInline'] as const

/** The families macOS shows. The accessory ones are for the Lock Screen and Apple Watch. */
const macFamilies: Partial<Record<(typeof widgetFamilies)[number], string>> = {
  small: '[.systemSmall]',
  medium: '[.systemMedium]',
  large: '[.systemLarge]',
  extraLarge: 'extraLargeFamily',
}

const declarationSchema = z.object({
  kind: z.string().regex(/^[A-Za-z0-9._-]*[A-Za-z0-9][A-Za-z0-9._-]*$/, 'kind may only contain letters, digits, ".", "_" and "-", and needs a letter or digit'),
  displayName: z.string(),
  description: z.string(),
  families: z.array(z.enum(widgetFamilies)).min(1),
  background: z.string().optional(),
})

export type WidgetDeclaration = z.infer<typeof declarationSchema>

/** What the widget extension links besides `nitro-ui-widgets` itself. */
export interface MacWidgets {
  files: string[]
  declarations: WidgetDeclaration[]
  modules: DiscoveredMacModule[]
  networking: boolean
}

/** The app's `*.widget.tsx` files, sorted so generated code is stable. */
export async function findWidgetFiles(root: string, directory: string): Promise<string[]> {
  const files: string[] = []
  try {
    for await (const path of new Bun.Glob('**/*.widget.tsx').scan({ cwd: resolve(root, directory), absolute: true })) files.push(path)
  } catch (error) {
    if (isMissingFile(error)) return []
    throw error
  }
  return files.sort()
}

// The metadata is read from the syntax tree, because widget code can import native modules that only load in a runtime.
const programSchema = z.object({ body: z.array(z.unknown()) })
const wrapperSchema = z.object({ type: z.enum(['TSAsExpression', 'TSSatisfiesExpression', 'ParenthesizedExpression']), expression: z.unknown() })
const exportSchema = z.object({ type: z.literal('ExportDefaultDeclaration'), declaration: z.unknown() })
const callSchema = z.object({
  type: z.literal('CallExpression'),
  callee: z.object({ type: z.literal('Identifier'), name: z.literal('defineWidget') }),
  arguments: z.tuple([z.unknown()]),
})
const objectSchema = z.object({ type: z.literal('ObjectExpression'), properties: z.array(z.unknown()) })
const propertySchema = z.object({
  type: z.literal('Property'),
  computed: z.literal(false),
  key: z.union([z.object({ type: z.literal('Identifier'), name: z.string() }), z.object({ type: z.literal('Literal'), value: z.string() })]),
  value: z.unknown(),
})
const literalSchema = z.object({ type: z.literal('Literal'), value: z.unknown() })
const arraySchema = z.object({ type: z.literal('ArrayExpression'), elements: z.array(z.unknown()) })

function unwrap(node: unknown): unknown {
  const wrapper = wrapperSchema.safeParse(node)
  return wrapper.success ? unwrap(wrapper.data.expression) : node
}

/** The value of a literal, or of an array of literals. `undefined` for any other expression. */
function literalValue(node: unknown): unknown {
  const value = unwrap(node)
  const literal = literalSchema.safeParse(value)
  if (literal.success) return literal.data.value
  const array = arraySchema.safeParse(value)
  if (array.success === false) return undefined
  const items = array.data.elements.map(literalValue)
  return items.includes(undefined) ? undefined : items
}

/** Reads a widget file's `defineWidget` metadata, which WidgetKit needs at build time, without running the file. */
export function readWidgetDeclaration(source: string, file: string): WidgetDeclaration {
  const program = programSchema.parse(parseAst(source, { lang: 'tsx' }, file))
  const exported = program.body.map((statement) => exportSchema.safeParse(statement)).find((statement) => statement.success)
  const call = callSchema.safeParse(unwrap(exported?.data?.declaration))
  const options = objectSchema.safeParse(call.success ? unwrap(call.data.arguments[0]) : undefined)
  if (options.success === false) throw new Error(`${displayPath(file)} must use \`export default defineWidget({ ... })\`.`)

  const metadata: Record<string, unknown> = {}
  for (const node of options.data.properties) {
    const property = propertySchema.safeParse(node)
    if (property.success === false) {
      throw new Error(`${displayPath(file)}: write each \`defineWidget\` property out by name, without spreads or computed names, so the build can read them.`)
    }
    const { key } = property.data
    const name = key.type === 'Identifier' ? key.name : key.value
    if (name in declarationSchema.shape === false) continue
    const value = literalValue(property.data.value)
    if (value === undefined) throw new Error(`${displayPath(file)}: write \`${name}\` as a literal, so the build can read it.`)
    metadata[name] = value
  }
  const parsed = declarationSchema.safeParse(metadata)
  if (parsed.success === false) {
    const issues = parsed.error.issues.map((issue) => `  ${issue.path.join('.')}: ${issue.message}`)
    throw new Error(`Invalid widget in ${displayPath(file)}:\n${issues.join('\n')}`)
  }
  return parsed.data
}

function swiftTypeName(kind: string): string {
  const words = kind.split(/[^A-Za-z0-9]+/).filter((word) => word !== '')
  const name = words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join('')
  return /^[A-Za-z]/.test(name) ? `${name}Widget` : `Widget${name}`
}

/** Throws when two widgets would share a kind or a generated Swift type. */
export function checkUniqueWidgets(declarations: WidgetDeclaration[]): void {
  const kinds = new Map<string, string>()
  for (const { kind } of declarations) {
    const type = swiftTypeName(kind)
    const other = kinds.get(type)
    if (other === kind) throw new Error(`Two widgets use the kind "${kind}". Each kind must be unique.`)
    if (other !== undefined) throw new Error(`The widget kinds "${other}" and "${kind}" are too similar: both become ${type} in Swift.`)
    kinds.set(type, kind)
  }
}

/** Drops widgets with only families that macOS doesn't show, with a warning. */
function macDeclarations(declarations: WidgetDeclaration[]): WidgetDeclaration[] {
  return declarations.filter((declaration) => {
    if (declaration.families.some((family) => macFamilies[family] !== undefined)) return true
    console.warn(`[nitro-ui-macos] Skipping widget "${declaration.kind}": macOS shows only the small, medium, large and extraLarge families.`)
    return false
  })
}

/** Swift that declares each widget to WidgetKit and hosts them in the extension. */
export function widgetsSwiftSource(declarations: WidgetDeclaration[], networking: boolean): string {
  const structs = declarations.map((declaration) => {
    const families = declaration.families.flatMap((family) => macFamilies[family] ?? []).join(' + ')
    const background = declaration.background === undefined ? '' : `\n      background: "${escapeSwiftString(declaration.background)}",`
    return `struct ${swiftTypeName(declaration.kind)}: Widget {
  var body: some WidgetConfiguration {
    NitroWidgetConfiguration.make(
      kind: "${escapeSwiftString(declaration.kind)}",
      displayName: "${escapeSwiftString(declaration.displayName)}",
      description: "${escapeSwiftString(declaration.description)}",
      families: ${families},${background}
      modules: modules
    )
  }
}`
  })
  const modules = ['RuntimeModule { nitroUIRegisterWidgetModules() }']
  if (networking) modules.push('.networking')
  return `// Generated by nitro-ui-macos. Do not edit.
import NitroUIRuntimeCore
${networking ? 'import NitroUIRuntimeNetworking\n' : ''}import NitroUIWidgetsCxx
import NitroWidgetsExtension
import SwiftUI
import WidgetKit

private var modules: [RuntimeModule] {
  return [${modules.join(', ')}]
}

private var extraLargeFamily: [WidgetFamily] {
  if #available(macOS 14.0, *) { return [.systemExtraLarge] }
  return []
}

@main
struct NitroUIWidgetBundle: WidgetBundle {
  var body: some Widget {
${declarations.map((declaration) => `    ${swiftTypeName(declaration.kind)}()`).join('\n')}
  }
}

${structs.join('\n\n')}
`
}

const reachedSchema = z.array(z.string())
const extensionManifestSchema = z.object({ name: z.string().optional(), nitroUIAppExtension: z.boolean().optional() })

/** The directory of the package each file belongs to. */
async function packageDirectories(files: Iterable<string>): Promise<Set<string>> {
  const directories = new Set<string>()
  const visited = new Set<string>()
  for (const file of files) {
    let directory = dirname(file)
    while (visited.has(directory) === false) {
      visited.add(directory)
      if (await fileExists(join(directory, 'package.json'))) {
        directories.add(directory)
        break
      }
      const parent = dirname(directory)
      if (parent === directory) break
      directory = parent
    }
  }
  return directories
}

async function runWidgetWorker(root: string, args: string[], envFile: string | undefined): Promise<void> {
  const bundler = packageDirectory('nitro-ui-bundler', resolutionRoots(root))
  const command = [
    process.execPath,
    '--preload',
    resolve(import.meta.dir, 'preload.ts'),
    resolve(import.meta.dir, 'widgetWorker.ts'),
    '--bundler',
    bundler,
    '--root',
    resolve(root),
    '--entry',
    widgetsEntry(root),
    ...args,
  ]
  if (envFile !== undefined) command.push('--env-file', envFile)
  await runQuiet(command, { cwd: root, env: { ...process.env, NITRO_UI_MACOS_BUNDLER_DIRECTORY: bundler }, filter: widgetBundlerOutput })
}

function widgetsEntry(root: string): string {
  return join(root, '.nitro/macos/widgets/index.ts')
}

/**
 * Reads the app's widgets and which native modules their code imports, so the extension links only those. Returns
 * `undefined` for an app without widgets.
 */
export async function prepareWidgets(options: {
  root: string
  config: Pick<ResolvedMacOSConfig, 'widgets' | 'scheme' | 'bundlerPlugins'>
  modules: DiscoveredMacModule[]
  networkingDirectory: string
  envFile?: string
}): Promise<MacWidgets | undefined> {
  const { root, config, modules } = options
  const stage = join(root, '.nitro/macos/widgets')
  const all = await findWidgetFiles(root, config.widgets)
  const read = await Promise.all(all.map(async (file) => ({ file: file, declaration: readWidgetDeclaration(await readFile(file, 'utf8'), file) })))
  checkUniqueWidgets(read.map((widget) => widget.declaration))
  const declarations = macDeclarations(read.map((widget) => widget.declaration))
  if (declarations.length === 0) {
    await rm(stage, { recursive: true, force: true })
    return undefined
  }
  if (modules.some((module) => module.packageName === 'nitro-ui-widgets') === false) {
    throw new Error('The app has *.widget.tsx files but does not depend on nitro-ui-widgets. Run `bun add nitro-ui-widgets`.')
  }
  const files = read.filter((widget) => declarations.includes(widget.declaration)).map((widget) => widget.file)

  // A widget can create a <Link> while its module loads, so the scheme is set in a module imported before all of them.
  await writeChanged(join(stage, 'setup.ts'), `// Generated by nitro-ui-macos. Do not edit.
import { configureURLScheme } from 'nitro-ui-widgets/register'

configureURLScheme(${config.scheme === undefined ? 'undefined' : JSON.stringify(config.scheme)})
`)
  await writeChanged(widgetsEntry(root), `// Generated by nitro-ui-macos. Do not edit.
import './setup'
import { registerWidgets } from 'nitro-ui-widgets/register'
${files.map((file, index) => `import widget${index} from ${JSON.stringify(file)}`).join('\n')}

registerWidgets([${files.map((_, index) => `widget${index}`).join(', ')}])
`)

  const reachedPath = join(stage, 'reached.json')
  await runWidgetWorker(root, ['--plugins', JSON.stringify(config.bundlerPlugins), '--reached', reachedPath], options.envFile)
  const reached: string[] = []
  for (const path of reachedSchema.parse(JSON.parse(await readFile(reachedPath, 'utf8')))) {
    try {
      reached.push(await realpath(path))
    } catch (error) {
      // A module a bundler plugin made up has no file.
      if (isMissingFile(error) === false) throw error
    }
  }
  const blocked: string[] = []
  for (const directory of await packageDirectories(reached)) {
    const manifest = extensionManifestSchema.parse(JSON.parse(await readFile(join(directory, 'package.json'), 'utf8')))
    if (manifest.nitroUIAppExtension === false) blocked.push(manifest.name ?? basename(directory))
  }
  if (blocked.length > 0) {
    throw new Error(`Widgets import ${blocked.sort().join(', ')}, which can't run in a widget extension. Move that code out of the widget files and the modules they import.`)
  }
  const reaches = async (directory: string): Promise<boolean> => {
    const prefix = `${await realpath(directory)}${sep}`
    return reached.some((path) => path.startsWith(prefix))
  }
  const linked: DiscoveredMacModule[] = []
  for (const module of modules) {
    if (module.packageName === 'nitro-ui-widgets' || (await reaches(module.directory))) linked.push(module)
  }
  return { files: files, declarations: declarations, modules: linked, networking: await reaches(options.networkingDirectory) }
}

/** Bundles the widgets for the extension: JavaScript in Debug, Hermes bytecode in Release. Returns the resource's path. */
export async function bundleWidgets(options: {
  root: string
  config: Pick<ResolvedMacOSConfig, 'bundlerPlugins'>
  release: boolean
  directory: string
  envFile?: string
}): Promise<string> {
  const output = join(options.directory, options.release ? 'widgets.hbc' : 'widgets.js')
  const args = ['--plugins', JSON.stringify(options.config.bundlerPlugins), '--output', output]
  if (options.release) args.push('--release')
  await runWidgetWorker(options.root, args, options.envFile)
  return output
}
