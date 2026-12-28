import { join } from 'node:path'
import { z } from 'zod'
import { readPackageManifest, tryPackageDirectory } from './packageDirectory'

export const SUPPORTED_NITRO_UI_VERSION = '0.8.0'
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

const OPTIONAL_CHECKED_NITRO_UI_PACKAGES = [
  'nitro-links',
  'nitro-mmkv',
  'nitro-ui-cli',
  'nitro-ui-glass',
  'nitro-ui-harness',
  'nitro-ui-layout-starlight',
  'nitro-ui-layout-yoga',
  'nitro-ui-widgets',
] as const

const versionManifestSchema = z.object({
  name: z.string(),
  version: z.string(),
})

const desktopManifestSchema = z.object({
  version: z.string(),
  peerDependencies: z.record(z.string(), z.string()).optional(),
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
    name === 'nitro-links' ||
    name === 'nitro-mmkv' ||
    name === 'nitro-networking' ||
    name.startsWith('nitro-ui-')
  ) {
    if (name === 'nitro-ui-macos' || name === 'nitro-ui-windows' || name === 'nitro-ui-desktop') {
      return undefined
    }
    return SUPPORTED_NITRO_UI_VERSION
  }
  return undefined
}

/** `cli` is the package name of the CLI checking, for the message. */
export function assertExactSupportedVersion(cli: string, name: string, actualVersion: string, expectedVersion: string): void {
  if (actualVersion !== expectedVersion) {
    throw new Error(
      `Unsupported ${name} version ${actualVersion} (expected ${expectedVersion}). ` +
      `${cli} only supports NitroUI ${SUPPORTED_NITRO_UI_VERSION} and nitro-core ${SUPPORTED_NITRO_CORE_VERSION}.`,
    )
  }
}

export async function verifyInstalledVersions(options: {
  cli: string
  root: string
  searchRoots: string[]
  layoutEngine: string
}): Promise<Map<string, ResolvedVersion>> {
  const { cli, root, searchRoots, layoutEngine } = options
  const resolved = new Map<string, ResolvedVersion>()

  const verify = async (name: string, directory: string): Promise<void> => {
    const manifestContents = await readPackageManifest(join(directory, 'package.json'))
    const manifest = versionManifestSchema.parse(manifestContents)
    const expected = expectedVersionForPackage(name)
    if (expected !== undefined) {
      assertExactSupportedVersion(cli, name, manifest.version, expected)
    }
    resolved.set(name, { name: name, version: manifest.version, directory: directory })
  }

  const requiredNames: string[] = [...REQUIRED_NITRO_UI_PACKAGES, layoutEngine, 'nitro-core']
  for (const name of requiredNames) {
    const directory = tryPackageDirectory(name, searchRoots)
    if (directory === undefined) {
      throw new Error(
        `Cannot find required package "${name}" from ${root}. Run \`bun install\` and ensure NitroUI ${SUPPORTED_NITRO_UI_VERSION} is installed.`,
      )
    }
    await verify(name, directory)
  }

  for (const name of OPTIONAL_CHECKED_NITRO_UI_PACKAGES) {
    if (resolved.has(name)) continue
    const directory = tryPackageDirectory(name, [root])
    if (directory !== undefined) await verify(name, directory)
  }

  return resolved
}

/**
 * nitro-ui-desktop's native code compiles against the CLI package's native overlays, so both must come from the same
 * release; a mismatched pair fails later as compiler errors that don't name the cause. `cli` is the CLI package's name
 * and directory.
 */
export async function verifyDesktopPackageVersion(
  desktopDirectory: string,
  cli: { name: string; directory: string },
): Promise<void> {
  const [desktopContents, cliContents] = await Promise.all([
    readPackageManifest(join(desktopDirectory, 'package.json')),
    readPackageManifest(join(cli.directory, 'package.json')),
  ])
  const desktop = desktopManifestSchema.parse(desktopContents)
  const installed = versionManifestSchema.parse(cliContents)
  const required = desktop.peerDependencies?.[cli.name] ?? desktop.version
  if (required !== installed.version) {
    throw new Error(
      `nitro-ui-desktop ${desktop.version} needs ${cli.name} ${required}, but ${cli.name} ${installed.version} is installed. ` +
      `Install the same version of both, for example \`bun add ${cli.name}@${required} nitro-ui-desktop@${required}\`.`,
    )
  }
}
