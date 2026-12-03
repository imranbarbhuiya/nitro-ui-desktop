import { describe, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deriveBundleId, deriveProductName, macOSConfigSchema, readMacOSConfig } from '../src/config'
import { fileExists } from '../src/files'
import { initMacOS } from '../src/init'

describe('macOS config validation', () => {
  test('applies defaults for optional fields', () => {
    const parsed = macOSConfigSchema.parse({
      name: 'My Cool App',
      bundleId: 'com.example.my-cool-app',
    })
    expect(parsed).toEqual({
      name: 'My Cool App',
      bundleId: 'com.example.my-cool-app',
      version: '1.0.0',
      buildNumber: '1',
      minimumMacOS: '13.0',
    })
  })

  test('rejects invalid bundleId, product, minimumMacOS, and empty name', () => {
    expect(() => macOSConfigSchema.parse({ name: '', bundleId: 'com.example.app' })).toThrow()
    expect(() => macOSConfigSchema.parse({ name: 'App', bundleId: 'notabundleid' })).toThrow()
    expect(() => macOSConfigSchema.parse({ name: 'App', bundleId: 'com.example.app', product: '123Bad' })).toThrow()
    expect(() => macOSConfigSchema.parse({ name: 'App', bundleId: 'com.example.app', minimumMacOS: 'macOS13' })).toThrow()
  })

  test('derives valid Swift product identifiers and bundle IDs', () => {
    expect(deriveProductName('Desktop Lab')).toBe('DesktopLab')
    expect(deriveProductName('123App')).toBe('App123App')
    expect(deriveBundleId('Desktop Lab')).toBe('com.example.desktoplab')
  })
})

describe('initMacOS', () => {
  test('creates macos/ scaffold and never overwrites existing files or scripts', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nitro-macos-init-test-'))
    try {
      await writeFile(
        join(dir, 'package.json'),
        JSON.stringify({
          name: 'demo-app',
          scripts: {
            start: 'nitro-ui start',
            macos: 'custom-macos-script',
          },
        }),
      )
      await writeFile(join(dir, 'app.json'), JSON.stringify({ name: 'DemoApp' }))
      await writeFile(join(dir, '.gitignore'), 'node_modules/\n.nitro/\n')

      const first = await initMacOS({ root: dir, quiet: true })
      expect(first.created).toContain('macos/config.json')
      expect(first.created).toContain('macos/Package.swift')
      expect(first.created).toContain('macos/Sources/DemoApp/main.swift')
      expect(first.created).toContain('macos/Info.plist')
      expect(first.created).toContain('macos/Entitlements.plist')
      expect(first.created).toContain('macos/AppIcon.icns')
      expect(first.skipped).toEqual([])
      expect(await fileExists(join(dir, 'macos/AppIcon.icns'))).toBe(true)

      const resolved = await readMacOSConfig(dir)
      expect(resolved.name).toBe('DemoApp')
      expect(resolved.product).toBe('DemoApp')
      expect(resolved.bundleId).toBe('com.example.demoapp')

      // Customize config and main.swift, then re-run init to verify zero overwrites.
      const customMain = '// user customized\n'
      await writeFile(join(dir, 'macos/Sources/DemoApp/main.swift'), customMain)

      const second = await initMacOS({ root: dir, quiet: true })
      expect(second.created).toEqual([])
      expect(second.skipped).toContain('macos/Sources/DemoApp/main.swift')
      expect(await readFile(join(dir, 'macos/Sources/DemoApp/main.swift'), 'utf8')).toBe(customMain)

      // Existing package.json script "macos" must stay untouched while missing ones are added.
      const pkgText = await readFile(join(dir, 'package.json'), 'utf8')
      const pkg: unknown = JSON.parse(pkgText)
      expect(pkg).toMatchObject({
        scripts: {
          start: 'nitro-ui start',
          macos: 'custom-macos-script',
          'macos:start': 'nitro-ui-macos start',
          'macos:build': 'nitro-ui-macos build',
          'macos:prepare': 'nitro-ui-macos prepare',
          'macos:package': 'nitro-ui-macos package',
        },
      })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
