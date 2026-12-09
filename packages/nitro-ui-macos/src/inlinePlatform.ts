import { ScopeTracker, walk } from 'oxc-walker'
import { RolldownMagicString, type Plugin } from 'rolldown'
import type { ESTree } from 'rolldown/utils'

export type BundlePlatform = 'ios' | 'android' | 'macos'

const corePlatformModulePattern = /(?:^|[\\/])nitro-ui-core[\\/]src[\\/]Platform\.(?:ts|js|mjs)$/

const macOSRuntimePlatformModule = `export const Platform = {
  OS: 'macos',
  select(values) {
    if (values.macos !== undefined) {
      return values.macos
    }
    return values.ios
  },
}
`

const platformImportSources = new Set(['nitro-ui-core', 'nitro-ui-macos'])
const statementLists = new Set(['Program', 'BlockStatement', 'StaticBlock', 'SwitchCase', 'TSModuleBlock'])

/**
 * Replaces `Platform.OS` and `Platform.select(...)` for macOS bundles (falling back to `ios` when `macos` is absent)
 * and overrides the runtime `nitro-ui-core` Platform module for non-inlined dynamic accesses.
 *
 * When injected into unmodified `nitro-ui-bundler@0.3.0`, `'ios'` bundles are redirected to `'macos'` while `'android'` stays unchanged.
 */
export function inlinePlatform(platform: BundlePlatform): Plugin {
  const effectivePlatform: 'macos' | 'android' = platform === 'android' ? 'android' : 'macos'
  const isMacOS = effectivePlatform === 'macos'

  return {
    name: 'inline-platform',
    load: {
      filter: { id: corePlatformModulePattern },
      handler() {
        if (isMacOS === false) return null
        return { code: macOSRuntimePlatformModule, moduleType: 'js' }
      },
    },
    transform: {
      filter: { code: /nitro-ui-(?:core|macos)/, moduleType: ['js', 'jsx', 'ts', 'tsx'] },
      handler(code, _id, meta) {
        const lang = meta.moduleType
        if (lang !== 'js' && lang !== 'jsx' && lang !== 'ts' && lang !== 'tsx') return null
        let program: ESTree.Program
        try {
          program = this.parse(code, { lang: lang })
        } catch {
          // Rolldown parses the module next and reports the syntax error with its location, so the dev error sheet can
          // show the source. This parse's error has no location.
          return null
        }
        const names = new Set<string>()
        for (const statement of program.body) {
          if (statement.type !== 'ImportDeclaration') continue
          if (statement.importKind === 'type') continue
          if (platformImportSources.has(statement.source.value) === false) continue
          for (const specifier of statement.specifiers) {
            if (
              specifier.type === 'ImportSpecifier' &&
              specifier.importKind !== 'type' &&
              specifier.imported.type === 'Identifier' &&
              specifier.imported.name === 'Platform'
            ) {
              names.add(specifier.local.name)
            }
          }
        }
        if (names.size === 0) return null

        const context = this
        const output = new RolldownMagicString(code)
        const scopes = new ScopeTracker({ preserveExitedScopes: true })
        const statementStarts = new Set<number>()
        walk(program, {
          scopeTracker: scopes,
          enter(node, parent) {
            if (node.type === 'ExpressionStatement' && parent !== null && statementLists.has(parent.type)) {
              statementStarts.add(node.start)
            }
          },
        })
        scopes.freeze()

        const isPlatform = (node: ESTree.MemberExpression['object']) =>
          node.type === 'Identifier' && names.has(node.name) && scopes.getDeclaration(node.name)?.type === 'Import'

        let selectDepth = 0
        walk(program, {
          scopeTracker: scopes,
          enter(node) {
            if (node.type === 'MemberExpression') {
              if (node.computed || isPlatform(node.object) === false) return
              if (node.property.type !== 'Identifier' || node.property.name !== 'OS') return
              if (selectDepth > 0) {
                context.error("Platform.OS can't be used inside Platform.select. Use the value for each platform instead.", node.start)
              }
              output.overwrite(node.start, node.end, JSON.stringify(effectivePlatform))
            } else if (node.type === 'CallExpression' && isSelectCall(node, isPlatform)) {
              if (selectDepth > 0) {
                context.error("Platform.select calls can't be nested. Use a single Platform.select instead.", node.start)
              }
              selectDepth++
            }
          },
          leave(node) {
            if (node.type !== 'CallExpression' || isSelectCall(node, isPlatform) === false) return
            selectDepth--
            const values = node.arguments[0]
            if (node.arguments.length !== 1 || values?.type !== 'ObjectExpression') return
            for (const property of values.properties) {
              if (property.type !== 'Property' || property.computed || property.kind !== 'init' || property.method) return
            }
            let match = values.properties.find(
              (property) => property.type === 'Property' && propertyName(property.key) === effectivePlatform,
            )
            if (match === undefined && isMacOS) {
              match = values.properties.find(
                (property) => property.type === 'Property' && propertyName(property.key) === 'ios',
              )
            }
            if (match === undefined || match.type !== 'Property') return
            const separator = statementStarts.has(node.start) ? ';' : ''
            output.overwrite(node.start, node.end, `${separator}(${code.slice(match.value.start, match.value.end)})`)
          },
        })

        if (output.hasChanged() === false) return null
        return { code: output }
      },
    },
  }
}

function isSelectCall(node: ESTree.CallExpression, isPlatform: (node: ESTree.MemberExpression['object']) => boolean): boolean {
  const callee = node.callee
  if (callee.type !== 'MemberExpression' || callee.computed || isPlatform(callee.object) === false) return false
  return callee.property.type === 'Identifier' && callee.property.name === 'select'
}

function propertyName(key: ESTree.PropertyKey): string | undefined {
  if (key.type === 'Identifier') return key.name
  if (key.type === 'Literal' && typeof key.value === 'string') return key.value
  return undefined
}
