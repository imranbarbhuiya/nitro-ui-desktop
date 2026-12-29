import type { Plugin } from 'rolldown'
import { inlineDesktopPlatform, rendererIOSModules } from '#tooling/inlinePlatform'

export type BundlePlatform = 'ios' | 'android'

/**
 * Replaces `Platform.OS` and `Platform.select(...)` for Windows bundles (falling back to `ios` when `windows` is absent)
 * and overrides the runtime `nitro-ui-core` Platform module for non-inlined dynamic accesses.
 *
 * When injected into unmodified `nitro-ui-bundler`, `'ios'` bundles are redirected to `'windows'` while `'android'` stays unchanged.
 */
export function inlinePlatform(platform: BundlePlatform): Plugin {
  return inlineDesktopPlatform('windows', platform, rendererIOSModules)
}
