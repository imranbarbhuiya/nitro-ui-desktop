import type { Plugin } from 'rolldown'
import { inlineDesktopPlatform, rendererIOSModules } from '#tooling/inlinePlatform'

export type BundlePlatform = 'ios' | 'android' | 'macos'

/**
 * Framework modules in which `Platform` reads as `'ios'`, shared with Windows (`rendererIOSModules`). On macOS a view
 * deleted on a hidden screen gets no native signal, so without the host config's dispose its bitmap would stay until
 * the garbage collector frees the view.
 */
export const iosModules: readonly RegExp[] = [
  ...rendererIOSModules,
  // These do nothing or throw off iOS, and macOS has WidgetKit and SwiftUI too.
  /[\\/]nitro-ui-(?:widgets|swiftui)[\\/]src[\\/][^\\/]+\.ts$/,
]

/**
 * Replaces `Platform.OS` and `Platform.select(...)` for macOS bundles (falling back to `ios` when `macos` is absent)
 * and overrides the runtime `nitro-ui-core` Platform module for non-inlined dynamic accesses.
 *
 * When injected into unmodified `nitro-ui-bundler`, `'ios'` bundles are redirected to `'macos'` while `'android'` stays unchanged.
 */
export function inlinePlatform(platform: BundlePlatform): Plugin {
  return inlineDesktopPlatform('macos', platform, iosModules)
}
