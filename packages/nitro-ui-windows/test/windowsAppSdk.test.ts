import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
