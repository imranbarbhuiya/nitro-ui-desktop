import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveBundleInputs } from '../src/build'
import type { ResolvedMacOSConfig } from '../src/config'

const baseConfig: ResolvedMacOSConfig = {
  name: 'App',
  product: 'App',
  bundleId: 'com.example.app',
  version: '1.0.0',
  buildNumber: '1',
  minimumMacOS: '13.0',
  nativeModules: { include: [], exclude: [] },
  entry: 'src/index.tsx',
  layoutEngine: 'nitro-ui-layout-starlight',
  reactCompiler: true,
  bundlerPlugins: [],
  modules: [],
  iosProject: 'ios/NitroUI.xcodeproj',
  iosScheme: 'NitroUI',
  harnessServers: [],
  widgets: 'widgets',
}

async function withApp(body: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'nitro-macos-inputs-'))
  try {
    await mkdir(join(root, 'macos'), { recursive: true })
    await body(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

describe('bundle inputs from macos/config.json', () => {
  test('uses the default files only when they exist', async () => {
    await withApp(async (root) => {
      expect(await resolveBundleInputs(root, baseConfig)).toEqual({ icon: undefined, infoPlist: undefined, entitlements: undefined })
      await writeFile(join(root, 'macos/Info.plist'), '')
      await writeFile(join(root, 'macos/Entitlements.plist'), '')
      await writeFile(join(root, 'macos/AppIcon.icns'), '')
      expect(await resolveBundleInputs(root, baseConfig)).toEqual({
        icon: join(root, 'macos/AppIcon.icns'),
        infoPlist: join(root, 'macos/Info.plist'),
        entitlements: join(root, 'macos/Entitlements.plist'),
      })
    })
  })

  test('a configured path that does not exist is an error, naming the field', async () => {
    await withApp(async (root) => {
      await writeFile(join(root, 'macos/Entitlements.plist'), '')
      await expect(resolveBundleInputs(root, { ...baseConfig, entitlements: 'macos/Entitlments.plist' })).rejects.toThrow(
        'macos/config.json sets entitlements to "macos/Entitlments.plist"',
      )
      await expect(resolveBundleInputs(root, { ...baseConfig, infoPlist: 'macos/Missing.plist' })).rejects.toThrow(
        'sets infoPlist to "macos/Missing.plist"',
      )
      await expect(resolveBundleInputs(root, { ...baseConfig, icon: 'missing.png' })).rejects.toThrow('sets icon to "missing.png"')
    })
  })

  test('accepts an .iconset directory as the icon, but not a directory as a plist', async () => {
    await withApp(async (root) => {
      await mkdir(join(root, 'macos/AppIcon.iconset'))
      const inputs = await resolveBundleInputs(root, { ...baseConfig, icon: 'macos/AppIcon.iconset' })
      expect(inputs.icon).toBe(join(root, 'macos/AppIcon.iconset'))
      await expect(resolveBundleInputs(root, { ...baseConfig, infoPlist: 'macos/AppIcon.iconset' })).rejects.toThrow('sets infoPlist')
    })
  })
})
