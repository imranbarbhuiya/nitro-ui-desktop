import { desktopResolveOptions } from '#tooling/resolveOptions'
import type { BundlePlatform } from './inlinePlatform'

/** Replaces the bundler's `resolveOptions`, so macOS bundles pick `.macos` files. See `desktopResolveOptions`. */
export function resolveOptions(platform: BundlePlatform | undefined): ReturnType<typeof desktopResolveOptions> {
  return desktopResolveOptions('macos', platform)
}
