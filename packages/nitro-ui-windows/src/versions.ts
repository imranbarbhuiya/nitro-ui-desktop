import {
  verifyDesktopPackageVersion as verifySharedDesktopPackageVersion,
  verifyInstalledVersions as verifySharedInstalledVersions,
  type ResolvedVersion,
} from '#tooling/versions'
import { packageRoot } from './packageDirectory'

const CLI = 'nitro-ui-windows'

export function verifyInstalledVersions(options: {
  root: string
  searchRoots: string[]
  layoutEngine: string
}): Promise<Map<string, ResolvedVersion>> {
  return verifySharedInstalledVersions({ ...options, cli: CLI })
}

export function verifyDesktopPackageVersion(desktopDirectory: string): Promise<void> {
  return verifySharedDesktopPackageVersion(desktopDirectory, { name: CLI, directory: packageRoot() })
}
