import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  assertExactSupportedVersion,
  expectedVersionForPackage,
  REQUIRED_NITRO_UI_PACKAGES,
  SUPPORTED_NITRO_CORE_VERSION,
  SUPPORTED_NITRO_UI_VERSION,
} from '#tooling/versions'
import { isSupportedSwiftVersion, parseSwiftVersion } from '../src/toolchain'
import { verifyInstalledVersions } from '../src/versions'

async function writeFakeNodeModule(root: string, name: string, version: string): Promise<void> {
  const dir = join(root, 'node_modules', name)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'package.json'), JSON.stringify({ name: name, version: version }))
}

async function seedValidFixture(root: string): Promise<void> {
  await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'test-app', version: '1.0.0' }))
  for (const name of REQUIRED_NITRO_UI_PACKAGES) {
    await writeFakeNodeModule(root, name, SUPPORTED_NITRO_UI_VERSION)
  }
  await writeFakeNodeModule(root, 'nitro-ui-layout-starlight', SUPPORTED_NITRO_UI_VERSION)
  await writeFakeNodeModule(root, 'nitro-core', SUPPORTED_NITRO_CORE_VERSION)
}

describe('version checks', () => {
  test('expectedVersionForPackage maps NitroUI and nitro-core packages accurately', () => {
    expect(expectedVersionForPackage('nitro-ui-core')).toBe(SUPPORTED_NITRO_UI_VERSION)
    expect(expectedVersionForPackage('nitro-hermes')).toBe(SUPPORTED_NITRO_UI_VERSION)
    expect(expectedVersionForPackage('nitro-networking')).toBe(SUPPORTED_NITRO_UI_VERSION)
    expect(expectedVersionForPackage('nitro-links')).toBe(SUPPORTED_NITRO_UI_VERSION)
    expect(expectedVersionForPackage('nitro-core')).toBe(SUPPORTED_NITRO_CORE_VERSION)
    expect(expectedVersionForPackage('nitrogen')).toBe(SUPPORTED_NITRO_CORE_VERSION)
    expect(expectedVersionForPackage('nitro-ui-macos')).toBeUndefined()
    expect(expectedVersionForPackage('nitro-ui-desktop')).toBeUndefined()
    expect(expectedVersionForPackage('react')).toBeUndefined()
  })

  test('assertExactSupportedVersion rejects mismatched versions clearly', () => {
    expect(() => assertExactSupportedVersion('nitro-ui-macos', 'nitro-ui-core', '0.5.0', '0.5.0')).not.toThrow()
    expect(() => assertExactSupportedVersion('nitro-ui-macos', 'nitro-ui-core', '0.5.1', '0.5.0')).toThrow(
      /Unsupported nitro-ui-core version 0\.5\.1 \(expected 0\.5\.0\)/,
    )
    expect(() => assertExactSupportedVersion('nitro-ui-macos', 'nitro-core', '1.0.0', SUPPORTED_NITRO_CORE_VERSION)).toThrow(
      /Unsupported nitro-core version 1\.0\.0/,
    )
  })

  test('verifyInstalledVersions succeeds when all exact versions match', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nitro-macos-ver-ok-'))
    try {
      await seedValidFixture(dir)
      const resolved = await verifyInstalledVersions({
        root: dir,
        searchRoots: [dir],
        layoutEngine: 'nitro-ui-layout-starlight',
      })
      expect(resolved.get('nitro-ui-core')?.version).toBe(SUPPORTED_NITRO_UI_VERSION)
      expect(resolved.get('nitro-core')?.version).toBe(SUPPORTED_NITRO_CORE_VERSION)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('verifyInstalledVersions fails on wrong nitro-ui-renderer version', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nitro-macos-ver-bad-ui-'))
    try {
      await seedValidFixture(dir)
      await writeFakeNodeModule(dir, 'nitro-ui-renderer', '0.6.0')
      await expect(
        verifyInstalledVersions({
          root: dir,
          searchRoots: [dir],
          layoutEngine: 'nitro-ui-layout-starlight',
        }),
      ).rejects.toThrow(/Unsupported nitro-ui-renderer version 0\.6\.0 \(expected 0\.5\.0\)/)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('verifyInstalledVersions fails on wrong nitro-core version', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nitro-macos-ver-bad-core-'))
    try {
      await seedValidFixture(dir)
      await writeFakeNodeModule(dir, 'nitro-core', '1.0.0-alpha.nightly.999')
      await expect(
        verifyInstalledVersions({
          root: dir,
          searchRoots: [dir],
          layoutEngine: 'nitro-ui-layout-starlight',
        }),
      ).rejects.toThrow(/Unsupported nitro-core version 1\.0\.0-alpha\.nightly\.999/)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('verifyInstalledVersions fails on wrong optional nitro-ui-glass version in app root', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nitro-macos-ver-bad-glass-'))
    try {
      await seedValidFixture(dir)
      await writeFakeNodeModule(dir, 'nitro-ui-glass', '0.4.0')
      await expect(
        verifyInstalledVersions({
          root: dir,
          searchRoots: [dir],
          layoutEngine: 'nitro-ui-layout-starlight',
        }),
      ).rejects.toThrow(/Unsupported nitro-ui-glass version 0\.4\.0 \(expected 0\.5\.0\)/)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('verifyInstalledVersions fails on wrong optional nitro-links version in app root', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nitro-macos-ver-bad-links-'))
    try {
      await seedValidFixture(dir)
      await writeFakeNodeModule(dir, 'nitro-links', '0.6.0')
      await expect(
        verifyInstalledVersions({
          root: dir,
          searchRoots: [dir],
          layoutEngine: 'nitro-ui-layout-starlight',
        }),
      ).rejects.toThrow(/Unsupported nitro-links version 0\.6\.0 \(expected 0\.5\.0\)/)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('verifyInstalledVersions fails when a required package is missing', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nitro-macos-ver-missing-'))
    try {
      await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'empty-app', version: '1.0.0' }))
      await expect(
        verifyInstalledVersions({
          root: dir,
          searchRoots: [dir],
          layoutEngine: 'nitro-ui-layout-starlight',
        }),
      ).rejects.toThrow(/Cannot find required package/)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('Swift toolchain version parser', () => {
  test('parses Apple Swift and open-source Swift versions and enforces >= 6.4', () => {
    const swift642 = parseSwiftVersion('swift-driver version: 1.168.6 Apple Swift version 6.4.2 (swiftlang-6.4.2.1.9)')
    expect(swift642).toEqual({ major: 6, minor: 4, patch: 2, raw: '6.4.2' })
    expect(swift642 !== undefined && isSupportedSwiftVersion(swift642)).toBe(true)

    const swift640 = parseSwiftVersion('Apple Swift version 6.4 (swiftlang-6.4.0)')
    expect(swift640).toEqual({ major: 6, minor: 4, patch: 0, raw: '6.4.0' })
    expect(swift640 !== undefined && isSupportedSwiftVersion(swift640)).toBe(true)

    const swift7 = parseSwiftVersion('Swift version 7.0.1')
    expect(swift7 !== undefined && isSupportedSwiftVersion(swift7)).toBe(true)

    const swift63 = parseSwiftVersion('Apple Swift version 6.3.9 (swiftlang-6.3.9)')
    expect(swift63 !== undefined && isSupportedSwiftVersion(swift63)).toBe(false)

    const swift510 = parseSwiftVersion('Apple Swift version 5.10')
    expect(swift510 !== undefined && isSupportedSwiftVersion(swift510)).toBe(false)

    expect(parseSwiftVersion('not a swift banner')).toBeUndefined()
  })
})
