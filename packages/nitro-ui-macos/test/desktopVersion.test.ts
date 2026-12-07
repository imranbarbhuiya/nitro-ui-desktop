import { describe, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { verifyDesktopPackageVersion } from '../src/versions'

const macosVersion = (JSON.parse(await readFile(resolve(import.meta.dir, '../package.json'), 'utf8')) as { version: string }).version

async function withDesktopPackage(manifest: object, body: (directory: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'nitro-desktop-version-'))
  try {
    await writeFile(join(directory, 'package.json'), JSON.stringify({ name: 'nitro-ui-desktop', ...manifest }))
    await body(directory)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

describe('nitro-ui-desktop version', () => {
  test('accepts the nitro-ui-desktop release that matches this nitro-ui-macos', async () => {
    await withDesktopPackage({ version: macosVersion, peerDependencies: { 'nitro-ui-macos': macosVersion } }, async (directory) => {
      await verifyDesktopPackageVersion(directory)
    })
  })

  test('rejects a mismatched pair with the install command that fixes it', async () => {
    await withDesktopPackage({ version: '9.9.9', peerDependencies: { 'nitro-ui-macos': '9.9.9' } }, async (directory) => {
      await expect(verifyDesktopPackageVersion(directory)).rejects.toThrow(
        `nitro-ui-desktop 9.9.9 needs nitro-ui-macos 9.9.9, but nitro-ui-macos ${macosVersion} is installed. ` +
        'Install the same version of both, for example `bun add nitro-ui-macos@9.9.9 nitro-ui-desktop@9.9.9`.',
      )
    })
  })

  test('falls back to the version when an older nitro-ui-desktop has no peer dependency', async () => {
    await withDesktopPackage({ version: '0.0.1' }, async (directory) => {
      await expect(verifyDesktopPackageVersion(directory)).rejects.toThrow('needs nitro-ui-macos 0.0.1')
    })
  })

  test('the workspace packages are released together', async () => {
    const desktop = JSON.parse(await readFile(resolve(import.meta.dir, '../../nitro-ui-desktop/package.json'), 'utf8')) as {
      version: string
      peerDependencies?: Record<string, string>
    }
    expect(desktop.version).toBe(macosVersion)
    expect(desktop.peerDependencies?.['nitro-ui-macos']).toBe(macosVersion)
  })
})
