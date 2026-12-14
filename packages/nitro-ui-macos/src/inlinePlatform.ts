import type { Plugin } from 'rolldown'
import { inlineDesktopPlatform } from '#tooling/inlinePlatform'

export type BundlePlatform = 'ios' | 'android' | 'macos'

/**
 * Framework modules in which `Platform` reads as `'ios'`, because they turn on behaviour for iOS that the macOS renderer
 * has too.
 *
 * The reconciler host config disposes an Image view when React deletes it, on iOS only. An image view on a hidden screen
 * keeps its bitmap there and on macOS, and a view deleted on such a screen gets no native signal, so without the dispose
 * its bitmap would stay until the garbage collector frees the view.
 */
export const iosModules: readonly RegExp[] = [/[\\/]nitro-ui-renderer[\\/]src[\\/]NitroRendererHostConfig\.ts$/]

/**
 * Replaces `Platform.OS` and `Platform.select(...)` for macOS bundles (falling back to `ios` when `macos` is absent)
 * and overrides the runtime `nitro-ui-core` Platform module for non-inlined dynamic accesses.
 *
 * When injected into unmodified `nitro-ui-bundler@0.6.1`, `'ios'` bundles are redirected to `'macos'` while `'android'` stays unchanged.
 */
export function inlinePlatform(platform: BundlePlatform): Plugin {
  return inlineDesktopPlatform('macos', platform, iosModules)
}
