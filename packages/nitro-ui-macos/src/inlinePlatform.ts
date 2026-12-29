import type { Plugin } from 'rolldown'
import { inlineDesktopPlatform, rendererIOSModules } from '#tooling/inlinePlatform'

export type BundlePlatform = 'ios' | 'android'

/**
 * Replaces `Platform.OS` and `Platform.select(...)` for macOS bundles (falling back to `ios` when `macos` is absent)
 * and overrides the runtime `nitro-ui-core` Platform module for non-inlined dynamic accesses.
 *
 * When injected into unmodified `nitro-ui-bundler`, `'ios'` bundles are redirected to `'macos'` while `'android'` stays unchanged.
 */
export function inlinePlatform(platform: BundlePlatform): Plugin {
  return inlineDesktopPlatform('macos', platform, rendererIOSModules)
}
