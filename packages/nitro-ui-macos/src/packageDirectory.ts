import { resolve } from 'node:path'
import { resolutionRoots as sharedResolutionRoots } from '#tooling/packageDirectory'

/** The nitro-ui-macos package directory, for its native overlays, templates, and manifest. */
export function packageRoot(): string {
  return resolve(import.meta.dir, '..')
}

export function resolutionRoots(appRoot: string): string[] {
  return sharedResolutionRoots(appRoot, packageRoot())
}
