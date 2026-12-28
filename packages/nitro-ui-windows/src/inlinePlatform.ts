import type { Plugin } from 'rolldown'
import { inlineDesktopPlatform, rendererIOSModules } from '#tooling/inlinePlatform'

export type BundlePlatform = 'ios' | 'android' | 'windows'

/**
 * Framework modules in which `Platform` reads as `'ios'`, shared with macOS (`rendererIOSModules`). On Windows a view
 * that leaves the tree lets go of what its loader gave it, but not of an `Image` object it shows, which without the
 * host config's dispose would stay until the garbage collector frees the view.
 */
export const iosModules: readonly RegExp[] = [
  ...rendererIOSModules,
  // These do nothing or throw off iOS, and Windows draws the same widgets on the Widgets Board.
  /[\\/]nitro-ui-(?:widgets|swiftui)[\\/]src[\\/][^\\/]+\.ts$/,
]

/**
 * Replaces `Platform.OS` and `Platform.select(...)` for Windows bundles (falling back to `ios` when `windows` is absent)
 * and overrides the runtime `nitro-ui-core` Platform module for non-inlined dynamic accesses.
 *
 * When injected into unmodified `nitro-ui-bundler`, `'ios'` bundles are redirected to `'windows'` while `'android'` stays unchanged.
 */
export function inlinePlatform(platform: BundlePlatform): Plugin {
  return inlineDesktopPlatform('windows', platform, iosModules)
}
