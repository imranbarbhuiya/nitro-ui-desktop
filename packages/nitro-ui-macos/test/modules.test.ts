import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileExists } from '#tooling/files'
import {
  addMacOSPlatform,
  discoverMacModules,
  generateMacModules,
  packageDeclaresMacOS,
  unconditionalIOSImport,
} from '../src/modules'
import { notMacOS } from './macosOnly'

describe('packageDeclaresMacOS', () => {
  test('detects macOS in single-line and multiline platforms declarations', () => {
    expect(packageDeclaresMacOS('let package = Package(name: "A", platforms: [.macOS(.v13)])')).toBe(true)
    expect(packageDeclaresMacOS('let package = Package(name: "A", platforms: [.iOS(.v16), .macOS(.v14)])')).toBe(true)
    expect(
      packageDeclaresMacOS(`
        let package = Package(
          name: "A",
          platforms: [
            .iOS(.v16),
            SupportedPlatform.macOS(.v13),
          ]
        )
      `),
    ).toBe(true)
  })

  test('rejects iOS-only manifests and commented-out macOS declarations', () => {
    expect(packageDeclaresMacOS('let package = Package(name: "A", platforms: [.iOS(.v16)])')).toBe(false)
    expect(packageDeclaresMacOS('let package = Package(name: "A")')).toBe(false)
    expect(
      packageDeclaresMacOS(`
        let package = Package(
          name: "A",
          platforms: [
            .iOS(.v16),
            // .macOS(.v13)
            /* .macOS(.v14) */
          ]
        )
      `),
    ).toBe(false)
    expect(
      packageDeclaresMacOS(`
        let note = "platforms: [.macOS(.v13)]"
        let package = Package(name: "A", platforms: [.iOS(.v16)])
      `),
    ).toBe(false)
  })
})

describe('discoverMacModules', () => {
  test('discovers macOS deps, nitro-macos.json deps, overlay glass, local Modules/*, and skips non-Mac modules', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nitro-macos-modules-test-'))
    try {
      await writeFile(
        join(dir, 'package.json'),
        JSON.stringify({
          name: 'consumer',
          dependencies: {
            'nitro-links': '0.8.0',
            'nitro-mmkv': '0.8.0',
            'nitro-ui-desktop': '0.0.1',
            'nitro-ui-glass': '0.8.0',
            'ios-only-camera': '1.0.0',
            'android-only-mod': '1.0.0',
          },
        }),
      )

      // 1. Cross-platform module with macOS in Package.swift (like nitro-mmkv)
      const mmkvDir = join(dir, 'node_modules/nitro-mmkv')
      await mkdir(mmkvDir, { recursive: true })
      await writeFile(join(mmkvDir, 'package.json'), JSON.stringify({ name: 'nitro-mmkv', version: '0.8.0' }))
      await writeFile(
        join(mmkvDir, 'nitro.json'),
        JSON.stringify({ environment: 'bare', cxxNamespace: ['storage'], apple: { moduleName: 'NitroStorage' } }),
      )
      await writeFile(join(mmkvDir, 'Package.swift'), 'let package = Package(name: "NitroStorage", platforms: [.iOS(.v16), .macOS(.v13)])')

      // 1b. Module whose UIKit sources nitro-ui-macos replaces (nitro-links' ios/)
      const linksDir = join(dir, 'node_modules/nitro-links')
      await mkdir(join(linksDir, 'ios'), { recursive: true })
      await writeFile(join(linksDir, 'package.json'), JSON.stringify({ name: 'nitro-links', version: '0.8.0' }))
      await writeFile(
        join(linksDir, 'nitro.json'),
        JSON.stringify({ environment: 'bare', cxxNamespace: ['links'], apple: { moduleName: 'NitroLinks' } }),
      )
      await writeFile(join(linksDir, 'Package.swift'), 'let package = Package(name: "NitroLinks", platforms: [.iOS(.v16), .macOS(.v13)])')
      await writeFile(join(linksDir, 'ios/HybridLinking.swift'), 'internal import UIKit\n')

      // 2. macOS-only module using nitro-macos.json (like nitro-ui-desktop)
      const desktopDir = join(dir, 'node_modules/nitro-ui-desktop')
      await mkdir(desktopDir, { recursive: true })
      await writeFile(join(desktopDir, 'package.json'), JSON.stringify({ name: 'nitro-ui-desktop', version: '0.0.1' }))
      await writeFile(
        join(desktopDir, 'nitro-macos.json'),
        JSON.stringify({ environment: 'bare', cxxNamespace: ['desktop'], apple: { moduleName: 'NitroDesktop' } }),
      )
      await writeFile(join(desktopDir, 'Package.swift'), 'let package = Package(name: "NitroDesktop", platforms: [.macOS(.v13)])')

      // 3. Upstream iOS-only Package.swift satisfied by nitro-ui-macos overlay (nitro-ui-glass)
      const glassDir = join(dir, 'node_modules/nitro-ui-glass')
      await mkdir(glassDir, { recursive: true })
      await writeFile(join(glassDir, 'package.json'), JSON.stringify({ name: 'nitro-ui-glass', version: '0.8.0' }))
      await writeFile(
        join(glassDir, 'nitro.json'),
        JSON.stringify({ environment: 'bare', cxxNamespace: ['glass'], apple: { moduleName: 'NitroGlass' } }),
      )
      await writeFile(join(glassDir, 'Package.swift'), 'let package = Package(name: "NitroGlass", platforms: [.iOS(.v16)])')

      // 4. Third-party iOS-only module -> must be skipped with warning reason
      const iosOnlyDir = join(dir, 'node_modules/ios-only-camera')
      await mkdir(iosOnlyDir, { recursive: true })
      await writeFile(join(iosOnlyDir, 'package.json'), JSON.stringify({ name: 'ios-only-camera', version: '1.0.0' }))
      await writeFile(
        join(iosOnlyDir, 'nitro.json'),
        JSON.stringify({ environment: 'bare', cxxNamespace: ['camera'], apple: { moduleName: 'NitroCamera' } }),
      )
      await writeFile(join(iosOnlyDir, 'Package.swift'), 'let package = Package(name: "NitroCamera", platforms: [.iOS(.v16)])')

      // 5. Android-only module (no Package.swift) -> must be skipped
      const androidOnlyDir = join(dir, 'node_modules/android-only-mod')
      await mkdir(androidOnlyDir, { recursive: true })
      await writeFile(join(androidOnlyDir, 'package.json'), JSON.stringify({ name: 'android-only-mod', version: '1.0.0' }))
      await writeFile(
        join(androidOnlyDir, 'nitro.json'),
        JSON.stringify({ environment: 'bare', cxxNamespace: ['droid'], apple: { moduleName: 'NitroDroid' } }),
      )

      // 6. Local app module under Modules/*
      const localDir = join(dir, 'Modules/Greeter')
      await mkdir(localDir, { recursive: true })
      await writeFile(join(localDir, 'package.json'), JSON.stringify({ name: 'greeter', version: '1.0.0' }))
      await writeFile(
        join(localDir, 'nitro.json'),
        JSON.stringify({ environment: 'bare', cxxNamespace: ['greeter'], apple: { moduleName: 'Greeter' } }),
      )
      await writeFile(join(localDir, 'Package.swift'), 'let package = Package(name: "Greeter", platforms: [.iOS(.v16), .macOS(.v13)])')

      const result = await discoverMacModules(dir, ['Modules/*'])

      const includedNames = result.included.map((item) => ({
        name: item.name,
        packageName: item.packageName,
        overlay: item.overlay,
        source: item.source,
      }))
      expect(includedNames).toEqual([
        { name: 'Greeter', packageName: 'greeter', overlay: false, source: 'configured' },
        { name: 'NitroLinks', packageName: 'nitro-links', overlay: false, source: 'dependency' },
        { name: 'NitroStorage', packageName: 'nitro-mmkv', overlay: false, source: 'dependency' },
        { name: 'NitroDesktop', packageName: 'nitro-ui-desktop', overlay: false, source: 'dependency' },
        { name: 'NitroGlass', packageName: 'nitro-ui-glass', overlay: true, source: 'dependency' },
      ])

      const skippedNames = result.skipped.map((item) => ({
        name: item.name,
        packageName: item.packageName,
      }))
      expect(skippedNames).toEqual([
        { name: 'NitroDroid', packageName: 'android-only-mod' },
        { name: 'NitroCamera', packageName: 'ios-only-camera' },
      ])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('rejects reserved NitroUI module names', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nitro-macos-modules-reserved-'))
    try {
      await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'consumer' }))
      const localDir = join(dir, 'Modules/Bad')
      await mkdir(localDir, { recursive: true })
      await writeFile(
        join(localDir, 'nitro.json'),
        JSON.stringify({ environment: 'bare', cxxNamespace: ['bad'], apple: { moduleName: 'NitroUIConflict' } }),
      )
      await writeFile(join(localDir, 'Package.swift'), 'let package = Package(name: "NitroUIConflict", platforms: [.macOS(.v13)])')
      await expect(discoverMacModules(dir, ['Modules/*'])).rejects.toThrow(/must have a unique module name/)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('unconditionalIOSImport', () => {
  test('finds iOS-only imports that macOS would compile', () => {
    expect(unconditionalIOSImport('import Foundation\nimport UIKit\n')).toBe('UIKit')
    expect(unconditionalIOSImport('internal import UIKit')).toBe('UIKit')
    expect(unconditionalIOSImport('@preconcurrency public import UIKit')).toBe('UIKit')
    expect(unconditionalIOSImport('import class UIKit.UIView')).toBe('UIKit')
    expect(unconditionalIOSImport('#import <UIKit/UIKit.h>')).toBe('UIKit')
    expect(unconditionalIOSImport('#if DEBUG\nlet a = 1\n#endif\nimport MessageUI')).toBe('MessageUI')
  })

  test('allows conditional imports and other frameworks', () => {
    expect(unconditionalIOSImport('#if canImport(UIKit)\nimport UIKit\n#endif')).toBeUndefined()
    expect(unconditionalIOSImport('#if os(macOS)\nimport AppKit\n#else\nimport UIKit\n#endif')).toBeUndefined()
    expect(unconditionalIOSImport('// import UIKit\nimport UIKitPlus\nimport Security')).toBeUndefined()
  })
})

describe('native module overrides', () => {
  async function app(sources: Record<string, string>): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'nitro-macos-overrides-test-'))
    await mkdir(join(dir, 'node_modules/haptics/ios'), { recursive: true })
    await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'consumer', dependencies: { haptics: '1.0.0' } }))
    await writeFile(join(dir, 'node_modules/haptics/package.json'), JSON.stringify({ name: 'haptics', version: '1.0.0' }))
    await writeFile(
      join(dir, 'node_modules/haptics/nitro.json'),
      JSON.stringify({ environment: 'bare', cxxNamespace: ['haptics'], apple: { moduleName: 'NitroHaptics' } }),
    )
    for (const [path, contents] of Object.entries(sources)) {
      await writeFile(join(dir, 'node_modules/haptics', path), contents)
    }
    return dir
  }

  const declaresMacOS = 'let package = Package(name: "NitroHaptics", platforms: [.iOS(.v16), .macOS(.v13)])'

  test.skipIf(notMacOS)('skips a module that declares macOS but imports UIKit, unless it is included', async () => {
    const dir = await app({ 'Package.swift': declaresMacOS, 'ios/Haptics.swift': 'import UIKit' })
    try {
      const detected = await discoverMacModules(dir, [])
      expect(detected.included).toEqual([])
      expect(detected.skipped[0]?.reason).toBe("ios/Haptics.swift imports UIKit, which macOS doesn't have")
      const forced = await discoverMacModules(dir, [], { include: ['haptics'], exclude: [] })
      expect(forced.included.map((module) => [module.packageName, module.forced])).toEqual([['haptics', true]])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('leaves out an excluded module', async () => {
    const dir = await app({ 'Package.swift': declaresMacOS, 'ios/Haptics.swift': 'import Foundation' })
    try {
      expect((await discoverMacModules(dir, [])).included).toHaveLength(1)
      const excluded = await discoverMacModules(dir, [], { include: [], exclude: ['haptics'] })
      expect(excluded.included).toEqual([])
      expect(excluded.skipped[0]?.reason).toBe('excluded in macos/config.json')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('excluding one of two modules with the same C++ namespace links the other', async () => {
    const dir = await app({ 'Package.swift': declaresMacOS })
    try {
      await mkdir(join(dir, 'node_modules/buzz'), { recursive: true })
      await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'consumer', dependencies: { buzz: '1.0.0', haptics: '1.0.0' } }))
      await writeFile(join(dir, 'node_modules/buzz/package.json'), JSON.stringify({ name: 'buzz', version: '1.0.0' }))
      await writeFile(
        join(dir, 'node_modules/buzz/nitro.json'),
        JSON.stringify({ environment: 'bare', cxxNamespace: ['haptics'], apple: { moduleName: 'NitroBuzz' } }),
      )
      await expect(discoverMacModules(dir, [])).rejects.toThrow('must have a unique module name and C++ namespace')
      const { included, skipped } = await discoverMacModules(dir, [], { include: [], exclude: ['buzz'] })
      expect(included.map((module) => module.packageName)).toEqual(['haptics'])
      expect(skipped.map((module) => module.packageName)).toEqual(['buzz'])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('adds macOS to a manifest that does not declare it', () => {
    expect(addMacOSPlatform('Package(name: "A", platforms: [.iOS(.v16)])', '.macOS(.v13)')).toBe('Package(name: "A", platforms: [.macOS(.v13), .iOS(.v16)])')
    expect(addMacOSPlatform(declaresMacOS, '.macOS(.v14)')).toBe(declaresMacOS)
    expect(() => addMacOSPlatform('Package(name: "A")', '.macOS(.v13)')).toThrow('no platforms list')
  })
})

describe('generateMacModules', () => {
  test('stages a temporary nitro.json for local nitro-macos.json modules and cleans it up', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nitro-macos-codegen-test-'))
    try {
      await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'consumer' }))

      const nitrogenDir = join(dir, 'node_modules/nitrogen')
      await mkdir(join(nitrogenDir, 'bin'), { recursive: true })
      await writeFile(join(nitrogenDir, 'package.json'), JSON.stringify({ name: 'nitrogen', version: '1.0.0' }))
      const logPath = join(dir, 'runs.log')
      await writeFile(
        join(nitrogenDir, 'bin/nitrogen.js'),
        `import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
if (!existsSync('nitro.json')) process.exit(2)
const cfg = JSON.parse(readFileSync('nitro.json', 'utf8'))
appendFileSync(${JSON.stringify(logPath)}, cfg.apple.moduleName + '\\n')
mkdirSync(join('nitrogen', 'generated'), { recursive: true })
writeFileSync(join('nitrogen', 'generated', 'hybrid-classes.json'), '{}')
`,
      )

      const localDir = join(dir, 'Modules/MacOnly')
      await mkdir(localDir, { recursive: true })
      await writeFile(join(localDir, 'package.json'), JSON.stringify({ name: 'mac-only', version: '1.0.0' }))
      await writeFile(
        join(localDir, 'nitro-macos.json'),
        JSON.stringify({ environment: 'bare', cxxNamespace: ['maconly'], apple: { moduleName: 'MacOnly' } }),
      )
      await writeFile(join(localDir, 'Package.swift'), 'let package = Package(name: "MacOnly", platforms: [.macOS(.v13)])')

      const discovered = await discoverMacModules(dir, ['Modules/*'])
      expect(discovered.included.map((item) => item.name)).toEqual(['MacOnly'])

      await generateMacModules({ root: dir, searchRoots: [dir], modules: discovered.included, clean: false })
      expect(await fileExists(join(localDir, 'nitro.json'))).toBe(false)
      expect(await fileExists(join(localDir, 'nitrogen/generated/hybrid-classes.json'))).toBe(true)
      expect((await readFile(logPath, 'utf8')).trim().split('\n')).toEqual(['MacOnly'])

      // Re-running without changes skips codegen based on the nitro-macos.json fingerprint.
      await generateMacModules({ root: dir, searchRoots: [dir], modules: discovered.included, clean: false })
      expect((await readFile(logPath, 'utf8')).trim().split('\n')).toEqual(['MacOnly'])

      // Failing nitrogen still cleans up the temporary nitro.json.
      await writeFile(join(nitrogenDir, 'bin/nitrogen.js'), 'process.exit(1)\n')
      await expect(
        generateMacModules({ root: dir, searchRoots: [dir], modules: discovered.included, clean: true }),
      ).rejects.toThrow()
      expect(await fileExists(join(localDir, 'nitro.json'))).toBe(false)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('leftover temporary nitro.json', () => {
  test('a copy left by a killed prepare is removed, and a real nitro.json is kept', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nitro-macos-leftover-test-'))
    try {
      await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'consumer' }))
      const config = JSON.stringify({ environment: 'bare', cxxNamespace: ['maconly'], apple: { moduleName: 'MacOnly' } })
      const localDir = join(dir, 'Modules/MacOnly')
      await mkdir(localDir, { recursive: true })
      await writeFile(join(localDir, 'Package.swift'), 'let package = Package(name: "MacOnly", platforms: [.macOS(.v13)])')
      await writeFile(join(localDir, 'nitro-macos.json'), config)
      await writeFile(join(localDir, 'nitro.json'), config)

      expect((await discoverMacModules(dir, ['Modules/*'])).included.map((item) => item.name)).toEqual(['MacOnly'])
      expect(await fileExists(join(localDir, 'nitro.json'))).toBe(false)

      const crossPlatform = JSON.stringify({ environment: 'bare', cxxNamespace: ['maconly'], apple: { moduleName: 'MacOnlyShared' } })
      await writeFile(join(localDir, 'nitro.json'), crossPlatform)
      expect((await discoverMacModules(dir, ['Modules/*'])).included.map((item) => item.name)).toEqual(['MacOnlyShared'])
      expect(await readFile(join(localDir, 'nitro.json'), 'utf8')).toBe(crossPlatform)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
