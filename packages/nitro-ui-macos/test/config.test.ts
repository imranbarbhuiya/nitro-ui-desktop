import { describe, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { fileExists } from '#tooling/files'
import { runCapture } from '#tooling/run'
import { parseJobs } from '../src/build'
import {
  deriveBundleId,
  deriveProductName,
  escapeSwiftString,
  escapeXml,
  extractPackageMacOSVersion,
  macOSConfigSchema,
  macOSPlatformClause,
  macOSVersionsMatch,
  readMacOSConfig,
} from '../src/config'
import { initMacOS } from '../src/init'
import { prepareMacOS } from '../src/prepare'
import { notMacOS } from './macosOnly'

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
      nativeModules: { include: [], exclude: [] },
    })
  })

  test('rejects invalid bundleId, product, minimumMacOS, and invalid names', () => {
    expect(() => macOSConfigSchema.parse({ name: '', bundleId: 'com.example.app' })).toThrow()
    expect(() => macOSConfigSchema.parse({ name: '   ', bundleId: 'com.example.app' })).toThrow()
    expect(() => macOSConfigSchema.parse({ name: 'Bad/Name', bundleId: 'com.example.app' })).toThrow()
    expect(() => macOSConfigSchema.parse({ name: '.HiddenApp', bundleId: 'com.example.app' })).toThrow()
    expect(() => macOSConfigSchema.parse({ name: 'Line\nBreak', bundleId: 'com.example.app' })).toThrow()
    expect(() => macOSConfigSchema.parse({ name: 'App', bundleId: 'notabundleid' })).toThrow()
    expect(() => macOSConfigSchema.parse({ name: 'App', bundleId: 'com.example.app', product: '123Bad' })).toThrow()
    expect(() => macOSConfigSchema.parse({ name: 'App', bundleId: 'com.example.app', minimumMacOS: 'macOS13' })).toThrow()
    expect(() => macOSConfigSchema.parse({ name: 'App', bundleId: 'com.example.app', minimumMacOS: '12.0' })).toThrow()
  })

  test('derives valid Swift product identifiers and bundle IDs', () => {
    expect(deriveProductName('Desktop Lab')).toBe('DesktopLab')
    expect(deriveProductName('123App')).toBe('App123App')
    expect(deriveProductName('日本語')).toBe('NitroMacOSApp')
    expect(deriveBundleId('Desktop Lab')).toBe('com.example.desktop-lab')
    expect(deriveBundleId('日本語')).toBe('com.example.nitrouiapp')
    expect(deriveBundleId('--weird--name--')).toBe('com.example.weird-name')
  })

  test('escapes Swift and XML strings safely', () => {
    expect(escapeSwiftString('Bob\'s "R&D" \\ <Café>')).toBe('Bob\'s \\"R&D\\" \\\\ <Café>')
    expect(escapeXml('Bob\'s "R&D" <Café> & Co')).toBe('Bob&apos;s &quot;R&amp;D&quot; &lt;Café&gt; &amp; Co')
  })

  test('formats and matches minimumMacOS versions across SwiftPM manifests', () => {
    expect(macOSPlatformClause('13.0')).toBe('.macOS(.v13)')
    expect(macOSPlatformClause('14.0')).toBe('.macOS(.v14)')
    expect(macOSPlatformClause('14.2')).toBe('.macOS("14.2")')
    expect(macOSPlatformClause('15.1.2')).toBe('.macOS("15.1.2")')
    expect(extractPackageMacOSVersion('platforms: [.macOS(.v14)]')).toBe('14.0')
    expect(extractPackageMacOSVersion('platforms: [.macOS("14.2")]')).toBe('14.2')
    expect(extractPackageMacOSVersion('/* .macOS(.v15) */\nplatforms: [.macOS(.v13)]')).toBe('13.0')
    expect(macOSVersionsMatch('13.0', '13.0.0')).toBe(true)
    expect(macOSVersionsMatch('13.0', '14.0')).toBe(false)
  })

  test('validates --jobs option', () => {
    expect(parseJobs(undefined)).toBeUndefined()
    expect(parseJobs('4')).toBe(4)
    expect(() => parseJobs('0')).toThrow()
    expect(() => parseJobs('-2')).toThrow()
    expect(() => parseJobs('abc')).toThrow()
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

  test.skipIf(notMacOS)('handles app names with quotes, &, <, backslashes, spaces, unicode, and leading digits', async () => {
    const names = [
      'Bob\'s "R&D" <Café> \\ 2026',
      '42 Rockets & Co',
      '日本語テスト',
    ]

    for (const appName of names) {
      const dir = await mkdtemp(join(tmpdir(), 'nitro-macos-names-test-'))
      try {
        await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'test-app' }))
        await initMacOS({ root: dir, name: appName, quiet: true })
        const config = await readMacOSConfig(dir)
        expect(config.name).toBe(appName)
        expect(config.product).toMatch(/^[A-Za-z][A-Za-z0-9_]*$/)

        const plistPath = join(dir, 'macos/Info.plist')
        const mainPath = join(dir, 'macos/Sources', config.product, 'main.swift')
        const plistCheck = await runCapture(['plutil', '-lint', plistPath], { cwd: dir })
        expect(plistCheck.exitCode).toBe(0)

        const plistUpdate = await runCapture(['plutil', '-replace', 'CFBundleDisplayName', '-string', appName, plistPath], { cwd: dir })
        expect(plistUpdate.exitCode).toBe(0)
        const plistCheckAfter = await runCapture(['plutil', '-lint', plistPath], { cwd: dir })
        expect(plistCheckAfter.exitCode).toBe(0)

        const swiftParse = await runCapture(['swiftc', '-parse', mainPath], { cwd: dir })
        expect(swiftParse.exitCode).toBe(0)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  })

  test('rejects app names with path separators without writing files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nitro-macos-badname-test-'))
    try {
      await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'test-app' }))
      await expect(initMacOS({ root: dir, name: 'Bad/App', quiet: true })).rejects.toThrow('must not contain "/"')
      expect(await fileExists(join(dir, 'macos/config.json'))).toBe(false)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('rejects minimumMacOS mismatch between macos/config.json and macos/Package.swift', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nitro-macos-minver-test-'))
    try {
      await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'test-app' }))
      await initMacOS({ root: dir, name: 'MinVerApp', quiet: true })
      const configPath = join(dir, 'macos/config.json')
      const config = z.record(z.string(), z.unknown()).parse(JSON.parse(await readFile(configPath, 'utf8')))
      config.minimumMacOS = '14.0'
      await writeFile(configPath, `${JSON.stringify(config, undefined, 2)}\n`)

      await expect(prepareMacOS(dir, { quiet: true })).rejects.toThrow(
        'macos/config.json sets minimumMacOS "14.0", but macos/Package.swift declares macOS "13.0"',
      )
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
