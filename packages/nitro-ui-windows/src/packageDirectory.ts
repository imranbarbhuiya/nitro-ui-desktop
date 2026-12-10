import { resolve } from 'node:path'
import { resolutionRoots as sharedResolutionRoots } from '#tooling/packageDirectory'

/** The nitro-ui-windows package directory, for its native sources and manifest. */
export function packageRoot(): string {
  return resolve(import.meta.dir, '..')
}

export function resolutionRoots(appRoot: string): string[] {
  return sharedResolutionRoots(appRoot, packageRoot())
}
