import { ScopeTracker, walk } from 'oxc-walker'
import { RolldownMagicString, type Plugin } from 'rolldown'
import type { ESTree } from 'rolldown/utils'

/** The desktop platforms a CLI bundles for. Each bundles as `'ios'` and has its own `nitro-ui-<platform>` package. */
export type DesktopPlatform = 'macos' | 'windows'

/**
 * Framework modules in which `Platform` reads as `'ios'` in a desktop bundle, because they turn on behaviour for iOS
 * that the desktop renderers have too. Each desktop CLI passes them to `inlineDesktopPlatform`.
 *
 * The reconciler host config disposes an Image view when React deletes it, on iOS only. An image view on a hidden screen
 * keeps its bitmap on iOS and on both desktop renderers, so without the dispose a view deleted there would keep it until
 * the garbage collector frees the view: on macOS a view deleted on a hidden screen gets no native signal, and on Windows
 * a view that leaves the tree lets go of what its loader gave it, but not of an `Image` object it shows.
 */
export const rendererIOSModules: readonly RegExp[] = [
  /[\\/]nitro-ui-renderer[\\/]src[\\/]NitroRendererHostConfig\.ts$/,
  // These do nothing or throw off iOS. macOS has WidgetKit and SwiftUI too, and Windows draws the same widgets on the
  // Widgets Board.
  /[\\/]nitro-ui-(?:widgets|swiftui)[\\/]src[\\/][^\\/]+\.ts$/,
]

const corePlatformModulePattern = /(?:^|[\\/])nitro-ui-core[\\/]src[\\/]Platform\.(?:ts|js|mjs)$/

function runtimePlatformModule(desktop: DesktopPlatform): string {
  return `export const Platform = {
  OS: '${desktop}',
  select(values) {
    if (values.${desktop} !== undefined) {
      return values.${desktop}
    }
    return values.ios
  },
}
`
}

const scriptLanguages = ['js', 'jsx', 'ts', 'tsx'] as const
const statementLists = new Set(['Program', 'BlockStatement', 'StaticBlock', 'SwitchCase', 'TSModuleBlock'])

/**
 * Replaces `Platform.OS` and `Platform.select(...)` for `desktop` bundles (falling back to `ios` when `desktop` is absent)
 * and overrides the runtime `nitro-ui-core` Platform module for non-inlined dynamic accesses.
 *
 * Desktop CLIs bundle with the unmodified bundler's `'ios'` platform, so `'ios'` bundles are redirected to `desktop`
 * while `'android'` stays unchanged.
 *
 * In a module whose path matches one of `iosModules`, the inlined `Platform` reads as `'ios'` in a desktop bundle. That
 * is for a framework module that turns behaviour on with `Platform.OS === 'ios'` when the desktop renderer has the same
 * behaviour and needs it on too.
 */
export function inlineDesktopPlatform(
  desktop: DesktopPlatform,
  platform: 'ios' | 'android',
  iosModules: readonly RegExp[] = [],
): Plugin {
  const effectivePlatform: DesktopPlatform | 'android' = platform === 'android' ? 'android' : desktop
  const isDesktop = effectivePlatform === desktop
  const runtimeModule = runtimePlatformModule(desktop)
  const platformImportSources = new Set(['nitro-ui-core', `nitro-ui-${desktop}`])
  const platformImportCode = new RegExp(`nitro-ui-(?:core|${desktop})`)

  return {
    name: 'inline-platform',
    load: {
      filter: { id: corePlatformModulePattern },
      handler() {
        if (isDesktop === false) return null
        return { code: runtimeModule, moduleType: 'js' }
      },
    },
    transform: {
      filter: { code: platformImportCode, moduleType: [...scriptLanguages] },
      handler(code, id, meta) {
        const lang = scriptLanguages.find((language) => language === meta.moduleType)
        if (lang === undefined) return null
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

        const readsAsIOS = isDesktop && iosModules.some((pattern) => pattern.test(id))
        const modulePlatform = readsAsIOS ? 'ios' : effectivePlatform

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
              output.overwrite(node.start, node.end, JSON.stringify(modulePlatform))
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
              (property) => property.type === 'Property' && propertyName(property.key) === modulePlatform,
            )
            if (match === undefined && isDesktop) {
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
