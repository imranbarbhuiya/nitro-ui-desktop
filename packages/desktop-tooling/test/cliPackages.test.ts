import { describe, expect, test } from 'bun:test'
import { readdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { expectedVersionForPackage } from '../src/versions'

// scripts/pack.ts copies this package's sources into each CLI that imports `#tooling/*`, where they resolve the
// CLI's own dependencies. Catch a mismatch here rather than when packing a release.

const packagesDirectory = resolve(import.meta.dir, '../..')
const manifestSchema = z.object({
  name: z.string(),
  version: z.string(),
  peerDependencies: z.record(z.string(), z.string()).optional(),
  peerDependenciesMeta: z.record(z.string(), z.object({ optional: z.boolean().optional() })).optional(),
  imports: z.record(z.string(), z.unknown()).optional(),
  dependencies: z.record(z.string(), z.string()).optional(),
  devDependencies: z.record(z.string(), z.string()).optional(),
})

async function readManifest(directory: string): Promise<z.infer<typeof manifestSchema>> {
  return manifestSchema.parse(JSON.parse(await readFile(join(directory, 'package.json'), 'utf8')))
}

describe('CLI packages using the shared tooling', async () => {
  const tooling = await readManifest(join(packagesDirectory, 'desktop-tooling'))
  const desktop = await readManifest(join(packagesDirectory, 'nitro-ui-desktop'))
  const clis: z.infer<typeof manifestSchema>[] = []
  for (const entry of await readdir(packagesDirectory)) {
    const manifest = await readManifest(join(packagesDirectory, entry))
    if (manifest.imports?.['#tooling/*'] !== undefined) clis.push(manifest)
  }

  test('nitro-ui-macos and nitro-ui-windows use it', () => {
    expect(clis.map((cli) => cli.name)).toEqual(expect.arrayContaining(['nitro-ui-macos', 'nitro-ui-windows']))
  })

  test.each(clis.map((cli) => [cli.name, cli] as const))('%s is an optional peer at the desktop release version', (name, cli) => {
    expect(expectedVersionForPackage(name)).toBeUndefined()
    expect(cli.version).toBe(desktop.version)
    expect(desktop.peerDependencies?.[name]).toBe(cli.version)
    expect(desktop.peerDependenciesMeta?.[name]?.optional).toBe(true)
  })

  test.each(clis.map((cli) => [cli.name, cli] as const))('%s resolves it from the workspace', (_name, cli) => {
    expect(cli.imports?.['#tooling/*']).toBe(`${tooling.name}/*`)
    expect(cli.devDependencies?.[tooling.name]).toBe('workspace:*')
  })

  test.each(clis.map((cli) => [cli.name, cli] as const))('%s depends on what it imports', (_name, cli) => {
    for (const [name, version] of Object.entries(tooling.dependencies ?? {})) {
      expect({ name: name, version: cli.dependencies?.[name] }).toEqual({ name: name, version: version })
    }
  })
})
