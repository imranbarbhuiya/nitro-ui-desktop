import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import * as fs from 'node:fs/promises'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runCapture } from '#tooling/run'
import {
  cppwinrtCommand,
  nugetDownloadUrl,
  nupkgFileName,
  packageCacheRoot,
  restorePackages,
  sha512Base64,
  tarExecutable,
  verifyPackageHash,
  WINDOWS_APP_SDK_PACKAGES,
  WINDOWS_APP_SDK_VERSION,
  type PinnedPackage,
} from '../src/windowsAppSdk'

const bytes = new TextEncoder().encode('not really a nupkg')
const pin: PinnedPackage = { id: 'Example.Package', version: '1.2.3', sha512: sha512Base64(bytes) }

describe('pins', () => {
  test('pin every Windows App SDK package to one release with a SHA-512', () => {
    for (const item of WINDOWS_APP_SDK_PACKAGES) {
      expect(Buffer.from(item.sha512, 'base64')).toHaveLength(64)
      if (item.id.startsWith('Microsoft.WindowsAppSDK.')) expect(item.version).toBe(WINDOWS_APP_SDK_VERSION)
    }
    expect(WINDOWS_APP_SDK_PACKAGES.map((item) => item.id)).toContain('Microsoft.Windows.CppWinRT')
  })

  test('name and locate packages as NuGet does', () => {
    expect(nupkgFileName(pin)).toBe('example.package.1.2.3.nupkg')
    expect(nugetDownloadUrl(pin)).toBe('https://api.nuget.org/v3-flatcontainer/example.package/1.2.3/example.package.1.2.3.nupkg')
    expect(packageCacheRoot({ NITRO_UI_WINDOWS_CACHE: 'my cache' })).toBe(join('my cache', 'nuget'))
  })
})

describe('verifyPackageHash', () => {
  test('accepts the pinned bytes and rejects anything else', () => {
    expect(() => verifyPackageHash(pin, bytes, 'test')).not.toThrow()
    expect(() => verifyPackageHash(pin, new TextEncoder().encode('tampered'), 'https://example.test/x.nupkg')).toThrow(/SHA-512/)
  })
})

describe('restorePackages', () => {
  let root: string
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'nitro ui windows sdk '))
  })
  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  test('refuses a download whose hash does not match, before extracting anything', async () => {
    const cacheRoot = join(root, 'cache')
    const options = { cacheRoot: cacheRoot, nugetFolder: join(root, 'nuget'), download: async () => new TextEncoder().encode('tampered') }
    await expect(restorePackages([pin], options)).rejects.toThrow(/SHA-512/)
    expect(await readdir(cacheRoot).catch(() => [])).toEqual([])
  })

  test('reuses a package whose marker matches the pin without downloading', async () => {
    const cacheRoot = join(root, 'cache')
    const directory = join(cacheRoot, 'example.package', '1.2.3')
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, '.nitro-ui-windows.sha512'), `${pin.sha512}\n`)
    const restored = await restorePackages([pin], {
      cacheRoot: cacheRoot,
      nugetFolder: join(root, 'nuget'),
      download: async () => {
        throw new Error('should not download')
      },
    })
    expect(restored.get(pin.id)).toBe(directory)
  })

  test('leaves nothing in the cache when extracting fails', async () => {
    const cacheRoot = join(root, 'cache')
    const log = spyOn(console, 'error').mockImplementation(() => {})
    try {
      // The pin's bytes are no archive.
      await expect(restorePackages([pin], { cacheRoot: cacheRoot, nugetFolder: join(root, 'nuget'), download: async () => bytes })).rejects.toThrow('tar')
    } finally {
      log.mockRestore()
    }
    expect(await readdir(join(cacheRoot, 'example.package'))).toEqual([])
  })

  /** An archive tar can extract, and its pin. */
  async function packedFile(): Promise<{ archive: Uint8Array; packed: PinnedPackage }> {
    await writeFile(join(root, 'file.txt'), 'content')
    await runCapture([tarExecutable(), '-cf', 'package.tar', 'file.txt'], { cwd: root })
    const archive = new Uint8Array(await readFile(join(root, 'package.tar')))
    return { archive: archive, packed: { ...pin, sha512: sha512Base64(archive) } }
  }

  test('keeps the package another command puts in place just before this one does', async () => {
    const { archive, packed } = await packedFile()
    const cacheRoot = join(root, 'cache')
    const directory = join(cacheRoot, 'example.package', '1.2.3')
    let placed = false
    const placeOther = () => {
      if (placed) return
      placed = true
      mkdirSync(directory, { recursive: true })
      writeFileSync(join(directory, '.nitro-ui-windows.sha512'), `${packed.sha512}\n`)
      writeFileSync(join(directory, 'in use'), '')
    }
    // The other command's folder appears at this one's first change to it, after every check it could make before.
    const { rm: remove, rename } = fs
    const removing = spyOn(fs, 'rm').mockImplementation((path, options) => {
      if (path === directory) placeOther()
      return remove(path, options)
    })
    const renaming = spyOn(fs, 'rename').mockImplementation((from, to) => {
      if (to === directory) placeOther()
      return rename(from, to)
    })
    try {
      await restorePackages([packed], { cacheRoot: cacheRoot, nugetFolder: join(root, 'nuget'), download: async () => archive })
    } finally {
      removing.mockRestore()
      renaming.mockRestore()
    }
    expect(placed).toBe(true)
    expect((await readdir(directory)).toSorted()).toEqual(['.nitro-ui-windows.sha512', 'in use'])
  })

  test('replaces a folder that is not the pinned package', async () => {
    const { archive, packed } = await packedFile()
    const cacheRoot = join(root, 'cache')
    const directory = join(cacheRoot, 'example.package', '1.2.3')
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'left over'), '')
    await restorePackages([packed], { cacheRoot: cacheRoot, nugetFolder: join(root, 'nuget'), download: async () => archive })
    expect((await readdir(directory)).toSorted()).toEqual(['.nitro-ui-windows.sha512', 'file.txt'])
  })

  test('keeps the package another command restored while this one was downloading', async () => {
    const { archive, packed } = await packedFile()
    const cacheRoot = join(root, 'cache')
    const options = { cacheRoot: cacheRoot, nugetFolder: join(root, 'nuget'), download: async () => archive }
    const directory = join(cacheRoot, 'example.package', '1.2.3')
    const restored = await restorePackages([packed], {
      ...options,
      download: async () => {
        await restorePackages([packed], options)
        await writeFile(join(directory, 'in use'), '')
        return archive
      },
    })
    expect(restored.get(pin.id)).toBe(directory)
    expect((await readdir(directory)).toSorted()).toEqual(['.nitro-ui-windows.sha512', 'file.txt', 'in use'])
    expect(await readdir(join(cacheRoot, 'example.package'))).toEqual(['1.2.3'])
  })
})

describe('tools', () => {
  test("extracts with Windows' own bsdtar, not a GNU tar on PATH", () => {
    expect(tarExecutable('win32', { SystemRoot: 'C:\\WINDOWS' })).toBe('C:\\WINDOWS\\System32\\tar.exe')
    expect(tarExecutable('darwin', {})).toBe('tar')
  })

  test('projects the SDK and the Windows App SDK metadata', () => {
    expect(cppwinrtCommand({ cppwinrt: 'cppwinrt.exe', sdkVersion: '10.0.26100.0', winmds: ['a.winmd', 'b.winmd'], outputDirectory: 'out' })).toEqual([
      'cppwinrt.exe',
      '-input',
      '10.0.26100.0',
      '-input',
      'a.winmd',
      '-input',
      'b.winmd',
      '-output',
      'out',
    ])
  })
})
