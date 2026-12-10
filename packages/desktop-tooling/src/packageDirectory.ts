import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

export function tryPackageDirectory(name: string, fromRoots: string[]): string | undefined {
  for (const root of fromRoots) {
    try {
      const anchor = join(root, 'package.json')
      const require = createRequire(anchor)
      const manifest = require.resolve(`${name}/package.json`)
      return dirname(manifest)
    } catch {
      // Try next resolution root.
    }
  }
  return undefined
}

export function packageDirectory(name: string, fromRoots: string[]): string {
  const found = tryPackageDirectory(name, fromRoots)
  if (found === undefined) {
    throw new Error(`Cannot resolve package "${name}". Run \`bun install\` and ensure it is installed.`)
  }
  return found
}

/** Where to resolve NitroUI packages from for the app at `appRoot`, ending with the CLI package's own directory. */
export function resolutionRoots(appRoot: string, cliDirectory: string): string[] {
  const seen = new Set<string>()
  const roots: string[] = []
  const add = (dir: string | undefined): void => {
    if (dir !== undefined && seen.has(dir) === false) {
      seen.add(dir)
      roots.push(dir)
    }
  }

  add(appRoot)
  // Walk direct NitroUI packages so transitive framework packages resolve under strict isolated linkers (pnpm, bun isolated).
  const seedPackages = [
    'nitro-ui-cli',
    'nitro-ui-renderer',
    'nitro-ui-navigation',
    'nitro-ui-runtime',
    'nitro-ui-core',
    'nitro-ui-bundler',
  ]
  for (const name of seedPackages) {
    add(tryPackageDirectory(name, roots))
  }
  add(cliDirectory)
  return roots
}

export async function readPackageManifest(path: string): Promise<unknown> {
  const contents = await readFile(path, 'utf8')
  return Bun.JSONC.parse(contents)
}
