import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readMacOSConfig, readOptionalAppConfig } from '../src/config'
import { initMacOS } from '../src/init'

async function withApp(body: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'nitro-macos-config-errors-'))
  try {
    await mkdir(join(root, 'macos'), { recursive: true })
    await body(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

describe('config file errors', () => {
  test('lists each problem on its own line under the file path', async () => {
    await withApp(async (root) => {
      await writeFile(join(root, 'macos/config.json'), JSON.stringify({ name: 'App', minimumMacOS: '12.0' }))
      const error = await readMacOSConfig(root).then(() => undefined, (caught: unknown) => caught)
      expect(error).toBeInstanceOf(Error)
      const message = (error as Error).message
      expect(message).toStartWith(`Invalid ${join(root, 'macos/config.json')}:\n`)
      expect(message).toContain('\n  bundleId: ')
      expect(message).toContain('\n  minimumMacOS: minimumMacOS must be 13.0 or newer')
      expect(message).not.toContain('"code"')
    })
  })

  test('rejects unknown keys, so a misspelled field is not silently ignored', async () => {
    await withApp(async (root) => {
      await writeFile(
        join(root, 'macos/config.json'),
        JSON.stringify({ name: 'App', bundleId: 'com.example.app', entitlments: 'macos/App.entitlements', nativeModules: { exlude: [] } }),
      )
      const error = await readMacOSConfig(root).then(() => undefined, (caught: unknown) => caught)
      expect((error as Error).message).toContain('"entitlments"')
      expect((error as Error).message).toContain('nativeModules: ')
      expect((error as Error).message).toContain('"exlude"')
    })
  })

  test('names the file on a JSON syntax error', async () => {
    await withApp(async (root) => {
      await writeFile(join(root, 'macos/config.json'), '{ "name": "App" "bundleId": }')
      await expect(readMacOSConfig(root)).rejects.toThrow(`Could not parse ${join(root, 'macos/config.json')}: `)
      await writeFile(join(root, 'app.json'), '{ "reactCompiler": "yes" }')
      await expect(readOptionalAppConfig(root)).rejects.toThrow(`Invalid ${join(root, 'app.json')}:\n  reactCompiler: `)
    })
  })

  test('init suggests --name when the package name is not a valid app name', async () => {
    await withApp(async (root) => {
      await writeFile(join(root, 'package.json'), JSON.stringify({ name: '@scope/app' }))
      await expect(initMacOS({ root: root, quiet: true })).rejects.toThrow(
        /Cannot create a macOS app named "@scope\/app" \(from the package.json name\):\n {2}name: .*\nPass --name <Name>/,
      )
    })
  })
})
