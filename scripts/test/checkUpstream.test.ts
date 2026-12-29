import { expect, test } from 'bun:test'
import { readdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { MAC_CORE_OVERRIDES } from '../../packages/nitro-ui-macos/src/prepare'
import { BUNDLER_FILES, buildMacCounterpartIndex, isLinkedSharedNativeFile, isUpstreamIOSFile, UPSTREAM_PACKAGES } from '../macos/check-upstream'

/** The report's section for a changed file of an upstream package. */
function section(pkgName: string, file: string): 'linked' | 'ios' | 'both' | undefined {
  const linked = isLinkedSharedNativeFile(pkgName, file)
  const ios = isUpstreamIOSFile(pkgName, file)
  if (linked && ios) return 'both'
  return linked ? 'linked' : ios ? 'ios' : undefined
}

test('reports the widget files the Mac overlay replaces with their Mac counterparts, and the others as linked', async () => {
  expect(section('nitro-ui-widgets', 'ios/HybridWidgets.swift')).toBe('ios')
  expect(section('nitro-ui-widgets', 'extension/WidgetHost.swift')).toBe('ios')
  expect(section('nitro-ui-widgets', 'ios/SavedTimelines.swift')).toBe('linked')
  expect(section('nitro-ui-widgets', 'nitrogen/generated/shared/c++/HybridWidgetsSpec.hpp')).toBe('linked')
  expect(section('nitro-ui-swiftui', 'ios/SwiftUITreeView.swift')).toBe('linked')
  expect((await buildMacCounterpartIndex()).get('nitro-ui-widgets')?.get('WidgetHost.swift')).toEqual([
    'packages/nitro-ui-macos/native/nitro-ui-widgets/extension/WidgetHost.swift',
  ])
})

test("reports nitro-mmkv's native files", async () => {
  expect(section('nitro-mmkv', 'ios/MMKVPlatform.mm')).toBe('ios')
  expect(section('nitro-mmkv', 'cpp/include/NitroStorage/MMKVPlatform.hpp')).toBe('linked')
  expect(section('nitro-mmkv', 'nitrogen/generated/apple/NitroStorageAutolinking.mm')).toBe('linked')
  expect(section('nitro-mmkv', 'nitrogen/generated/android/NitroStorageOnLoad.cpp')).toBeUndefined()
  expect(section('nitro-mmkv', 'android/src/main/cpp/MMKVPlatform.cpp')).toBeUndefined()
  expect((await buildMacCounterpartIndex()).get('nitro-mmkv')?.get('MMKVPlatform.mm')).toEqual(['packages/nitro-ui-macos/native/nitro-mmkv/ios/MMKVPlatform.mm'])
})

test('reports the Yoga layout engine and the bundler function the CLIs call', () => {
  expect(UPSTREAM_PACKAGES).toContain('nitro-ui-layout-yoga')
  expect(section('nitro-ui-layout-yoga', 'yoga/yoga/YGNode.cpp')).toBe('linked')
  expect(section('nitro-ui-layout-yoga', 'Sources/Layout.cpp')).toBe('linked')
  expect(section('nitro-ui-layout-yoga', 'README.md')).toBeUndefined()
  expect(BUNDLER_FILES).toContain('src/bundle.ts')
})

test('knows every nitro-ui-core file the Mac overlay replaces', async () => {
  const overlay = await readdir(resolve(import.meta.dir, '../../packages/nitro-ui-macos/native/nitro-ui-core/Sources/NitroUICoreMac'))
  expect([...MAC_CORE_OVERRIDES].sort()).toEqual(overlay.filter((file) => file.endsWith('.swift')).sort())
})
