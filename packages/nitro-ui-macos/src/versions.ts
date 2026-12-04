import { join } from 'node:path'
import { z } from 'zod'
import { readPackageManifest, tryPackageDirectory } from './packageDirectory'

export const SUPPORTED_NITRO_UI_VERSION = '0.3.0'
export const SUPPORTED_NITRO_CORE_VERSION = '1.0.0-alpha.nightly.137.gd4793c40b8b8'

export const REQUIRED_NITRO_UI_PACKAGES = [
  'nitro-hermes',
  'nitro-networking',
  'nitro-ui-bundler',
  'nitro-ui-core',
  'nitro-ui-dev',
  'nitro-ui-layout',
  'nitro-ui-navigation',
  'nitro-ui-renderer',
  'nitro-ui-runtime',
] as const

export const OPTIONAL_CHECKED_NITRO_UI_PACKAGES = [
  'nitro-mmkv',
  'nitro-ui-cli',
  'nitro-ui-glass',
  'nitro-ui-layout-starlight',
  'nitro-ui-layout-yoga',
] as const

const versionManifestSchema = z.object({
  name: z.string(),
  version: z.string(),
})

export interface ResolvedVersion {
  name: string
  version: string
  directory: string
}

export function expectedVersionForPackage(name: string): string | undefined {
  if (name === 'nitro-core' || name === 'nitrogen') {
    return SUPPORTED_NITRO_CORE_VERSION
  }
  if (
    name === 'nitro-hermes' ||
    name === 'nitro-mmkv' ||
    name === 'nitro-networking' ||
    name.startsWith('nitro-ui-')
  ) {
    if (name === 'nitro-ui-macos' || name === 'nitro-ui-desktop') {
      return undefined
    }
    return SUPPORTED_NITRO_UI_VERSION
  }
  return undefined
}

export function assertExactSupportedVersion(name: string, actualVersion: string, expectedVersion: string): void {
  if (actualVersion !== expectedVersion) {
    throw new Error(
      `Unsupported ${name} version ${actualVersion} (expected ${expectedVersion}). ` +
      `nitro-ui-macos only supports NitroUI ${SUPPORTED_NITRO_UI_VERSION} and nitro-core ${SUPPORTED_NITRO_CORE_VERSION}.`,
    )
  }
}

export async function verifyInstalledVersions(options: {
  root: string
  searchRoots: string[]
  layoutEngine: string
}): Promise<Map<string, ResolvedVersion>> {
  const { root, searchRoots, layoutEngine } = options
  const resolved = new Map<string, ResolvedVersion>()

  const requiredNames: string[] = [...REQUIRED_NITRO_UI_PACKAGES, layoutEngine, 'nitro-core']
  for (const name of requiredNames) {
    const directory = tryPackageDirectory(name, searchRoots)
    if (directory === undefined) {
      throw new Error(
        `Cannot find required package "${name}" from ${root}. Run \`bun install\` and ensure NitroUI ${SUPPORTED_NITRO_UI_VERSION} is installed.`,
      )
    }
    const manifestContents = await readPackageManifest(join(directory, 'package.json'))
    const manifest = versionManifestSchema.parse(manifestContents)
    const expected = expectedVersionForPackage(name)
    if (expected !== undefined) {
      assertExactSupportedVersion(name, manifest.version, expected)
    }
    resolved.set(name, { name: name, version: manifest.version, directory: directory })
  }

  for (const name of OPTIONAL_CHECKED_NITRO_UI_PACKAGES) {
    if (resolved.has(name)) continue
    const directory = tryPackageDirectory(name, [root])
    if (directory === undefined) continue
    const manifestContents = await readPackageManifest(join(directory, 'package.json'))
    const manifest = versionManifestSchema.parse(manifestContents)
    const expected = expectedVersionForPackage(name)
    if (expected !== undefined) {
      assertExactSupportedVersion(name, manifest.version, expected)
    }
    resolved.set(name, { name: name, version: manifest.version, directory: directory })
  }

  return resolved
}
