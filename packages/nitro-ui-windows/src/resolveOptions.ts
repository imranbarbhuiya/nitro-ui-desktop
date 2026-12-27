import { desktopResolveOptions } from '#tooling/resolveOptions'
import type { BundlePlatform } from './inlinePlatform'

/** Replaces the bundler's `resolveOptions`, so Windows bundles pick `.windows` files. See `desktopResolveOptions`. */
export function resolveOptions(platform: BundlePlatform | undefined): ReturnType<typeof desktopResolveOptions> {
  return desktopResolveOptions('windows', platform)
}
