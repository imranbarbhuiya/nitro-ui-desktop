import { verifyInstalledVersions as verifySharedInstalledVersions, type ResolvedVersion } from '#tooling/versions'

const CLI = 'nitro-ui-windows'

export function verifyInstalledVersions(options: {
  root: string
  searchRoots: string[]
  layoutEngine: string
}): Promise<Map<string, ResolvedVersion>> {
  return verifySharedInstalledVersions({ ...options, cli: CLI })
}
