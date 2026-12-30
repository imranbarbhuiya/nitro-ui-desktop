import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { lstat, mkdir, mkdtemp, readFile, readdir, readlink, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { assertInsideStage, linkPath } from '#tooling/files'
import { packageDirectory } from '#tooling/packageDirectory'
import { packageRoot } from '../src/packageDirectory'
import { prepareMacOS, SHARED_DEV_SWIFT_FILES } from '../src/prepare'
import { notMacOS } from './macosOnly'

let root: string

function upstream(packageName: string): Promise<string> {
  return realpath(packageDirectory(packageName, [packageRoot()]))
}

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'nitro-macos-staging-')))
  await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'staging-app' }))
  await mkdir(join(root, 'macos'))
  await writeFile(join(root, 'macos/config.json'), JSON.stringify({ name: 'Staging', bundleId: 'com.example.staging' }))
  await writeFile(join(root, 'macos/Package.swift'), 'let package = Package(name: "Staging", platforms: [.macOS(.v13)])\n')
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('prepare staging', () => {
  test('stages every framework package and prunes entries it no longer stages', async () => {
    const native = join(root, '.nitro/macos/native')
    await mkdir(join(native, 'nitro-ui-core/Sources/NitroUICore'), { recursive: true })
    await writeFile(join(native, 'stale-package'), '')
    await writeFile(join(native, 'nitro-ui-core/Sources/NitroUICore/Removed.swift'), '')

    const result = await prepareMacOS(root, { quiet: true })
    expect(result.nativeDirectory).toBe(native)
    expect((await readdir(native)).sort()).toEqual([
      'layout-provider',
      'nitro-core',
      'nitro-hermes',
      'nitro-networking',
      'nitro-ui-core',
      'nitro-ui-dev',
      'nitro-ui-layout',
      'nitro-ui-navigation',
      'nitro-ui-renderer',
      'nitro-ui-runtime',
    ])
    const coreFiles = await readdir(join(native, 'nitro-ui-core/Sources/NitroUICore'))
    expect(coreFiles).not.toContain('Removed.swift')
    // Mac replacements point into this package's native overlays, everything else into the installed upstream package.
    const displayLink = await readlink(join(native, 'nitro-ui-core/Sources/NitroUICore/AnimationFrameDisplayLink.swift'))
    expect(displayLink).toBe(resolve(import.meta.dir, '../native/nitro-ui-core/Sources/NitroUICoreMac/AnimationFrameDisplayLink.swift'))
    expect(await readlink(join(native, 'nitro-ui-core/Sources/NitroUICore/HybridAnimationFrameScheduler.swift')))
      .toBe(join(await upstream('nitro-ui-core'), 'Sources/NitroUICore/HybridAnimationFrameScheduler.swift'))
    const devFiles = await readdir(join(native, 'nitro-ui-dev/Sources/NitroUIDev'))
    expect(devFiles.sort()).toEqual([...SHARED_DEV_SWIFT_FILES].sort())
    for (const file of devFiles) {
      expect(await readlink(join(native, 'nitro-ui-dev/Sources/NitroUIDev', file)))
        .toBe(join(await upstream('nitro-ui-dev'), 'Sources/NitroUIDev', file))
    }
    // A shared file with a Mac version too would declare its class twice.
    const macDevFiles = await readdir(resolve(import.meta.dir, '../native/nitro-ui-dev/Sources/NitroUIDevMac'))
    expect(macDevFiles.filter((file) => SHARED_DEV_SWIFT_FILES.includes(file))).toEqual([])
    // Linking moved to nitro-links in NitroUI 0.5.0.
    expect(coreFiles).not.toContain('HybridLinking.swift')
    const manifest = await readFile(join(root, '.nitro/macos/NitroUIApp/Package.swift'), 'utf8')
    expect(manifest).toContain('.package(path: "../native/nitro-ui-dev")')
  }, 60_000)

  test('links nitro-links with the AppKit Linking in place of its UIKit sources', async () => {
    const installed = packageDirectory('nitro-links', [packageRoot()])
    await mkdir(join(root, 'node_modules'), { recursive: true })
    await symlink(installed, join(root, 'node_modules/nitro-links'))
    await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'staging-app', dependencies: { 'nitro-links': '0.8.0' } }))
    try {
      const result = await prepareMacOS(root, { quiet: true })
      expect(result.includedModules.map((module) => module.packageName)).toEqual(['nitro-links'])
      const staged = join(root, '.nitro/macos/native/app-nitrolinks')
      expect(await readlink(join(staged, 'ios'))).toBe(resolve(import.meta.dir, '../native/nitro-links/ios'))
      expect(await readlink(join(staged, 'nitrogen'))).toBe(join(await realpath(installed), 'nitrogen'))
      const manifest = await readFile(join(root, '.nitro/macos/NitroUIApp/Package.swift'), 'utf8')
      expect(manifest).toContain('.product(name: "NitroLinks", package: "app-nitrolinks")')
    } finally {
      await rm(join(root, 'node_modules'), { recursive: true, force: true })
      await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'staging-app' }))
    }
  }, 60_000)

  test.skipIf(notMacOS)('stages the widget packages and links only the modules widgets import', async () => {
    await mkdir(join(root, 'node_modules'), { recursive: true })
    for (const name of ['nitro-links', 'nitro-ui-widgets']) await symlink(packageDirectory(name, [packageRoot()]), join(root, 'node_modules', name))
    await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'staging-app', dependencies: { 'nitro-links': '0.8.0', 'nitro-ui-widgets': '0.8.0' } }))
    await mkdir(join(root, 'widgets'))
    await writeFile(join(root, 'widgets/steps.widget.tsx'), `import { defineWidget, Text } from 'nitro-ui-widgets'
export default defineWidget<number>({
  kind: 'steps', displayName: 'Steps', description: 'Steps today.', families: ['small'], placeholder: 0,
  timeline: () => ({ entries: [], refresh: 'never' }),
  render: (steps) => <Text>{String(steps)}</Text>,
})
`)
    const sources = join(root, '.nitro/macos/NitroUIApp/Sources')
    try {
      const { widgets } = await prepareMacOS(root, { quiet: true })
      expect(widgets?.modules.map((module) => module.packageName)).toEqual(['nitro-ui-widgets'])
      expect(widgets?.networking).toBe(false)
      const native = join(root, '.nitro/macos/native')
      expect(await readlink(join(native, 'app-nitrowidgets/ios/HybridWidgets.swift'))).toBe(resolve(import.meta.dir, '../native/nitro-ui-widgets/ios/HybridWidgets.swift'))
      expect(await readFile(join(native, 'nitro-ui-swiftui/Package.swift'), 'utf8')).toContain('.macOS(.v13)')
      expect(await readFile(join(root, '.nitro/macos/NitroUIApp/Package.swift'), 'utf8')).toContain('.executable(name: "NitroUIWidgets"')
      const registration = await readFile(join(sources, 'NitroUIWidgetsCxx/NitroUIWidgetsCxx.cpp'), 'utf8')
      expect(registration).toContain('margelo::nitro::widgets::registerHybridClasses()')
      expect(registration).not.toContain('NitroLinks')

      await rm(join(root, 'widgets'), { recursive: true })
      expect((await prepareMacOS(root, { quiet: true })).widgets).toBeUndefined()
      expect(await readFile(join(root, '.nitro/macos/NitroUIApp/Package.swift'), 'utf8')).not.toContain('NitroUIWidgets')
      expect(await readdir(sources)).not.toContain('NitroUIWidgets')
    } finally {
      await rm(join(root, 'node_modules'), { recursive: true, force: true })
      await rm(join(root, 'widgets'), { recursive: true, force: true })
      await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'staging-app' }))
    }
  }, 60_000)

  test('a Release prepare leaves the dev tools out of the app package', async () => {
    await prepareMacOS(root, { quiet: true, includeDev: false })
    const manifest = await readFile(join(root, '.nitro/macos/NitroUIApp/Package.swift'), 'utf8')
    expect(manifest).not.toContain('nitro-ui-dev')
  }, 60_000)
})

describe('linkPath', () => {
  test('creates, keeps, and repoints links, replacing a real directory', async () => {
    const stage = join(root, '.nitro/macos/link-test')
    await mkdir(join(stage, 'replaced'), { recursive: true })
    await writeFile(join(stage, 'replaced/file'), '')
    const first = join(root, 'macos')
    const second = join(root, '.nitro')

    await linkPath(join(stage, 'nested/link'), first, stage)
    expect(await readlink(join(stage, 'nested/link'))).toBe(first)
    await linkPath(join(stage, 'nested/link'), first, stage)
    await linkPath(join(stage, 'nested/link'), second, stage)
    expect(await readlink(join(stage, 'nested/link'))).toBe(second)
    await linkPath(join(stage, 'replaced'), first, stage)
    expect((await lstat(join(stage, 'replaced'))).isSymbolicLink()).toBe(true)
  })

  test('refuses to replace anything through a symlinked parent that leaves the stage', async () => {
    const stage = join(root, '.nitro/macos/escape-test')
    const outside = join(root, 'outside-package')
    await mkdir(join(outside, 'generated'), { recursive: true })
    await writeFile(join(outside, 'generated/keep.txt'), 'keep')
    await mkdir(stage, { recursive: true })
    await symlink(outside, join(stage, 'nitrogen'))

    await expect(linkPath(join(stage, 'nitrogen/generated'), join(root, 'macos'), stage)).rejects.toThrow('outside')
    await expect(assertInsideStage(join(stage, 'nitrogen'), stage)).rejects.toThrow('outside')
    expect(await readFile(join(outside, 'generated/keep.txt'), 'utf8')).toBe('keep')
  })

  test('refuses to create a link through a symlinked parent that leaves the stage', async () => {
    const stage = join(root, '.nitro/macos/escape-create-test')
    const outside = join(root, 'outside-create')
    await mkdir(outside, { recursive: true })
    await mkdir(stage, { recursive: true })
    await symlink(outside, join(stage, 'native'))

    await expect(linkPath(join(stage, 'native/pkg/link'), join(root, 'macos'), stage)).rejects.toThrow('outside')
    expect(await readdir(outside)).toEqual([])
  })
})
