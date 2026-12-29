import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { archFromProcessorArchitecture, isArm64X, outputDirectoryFor, peLoadsAs, peMachine, runsOn } from '../src/arch'
import { buildDirectoryName, configureCommand, executablePath, outputStampPath } from '../src/build'
import { appManifestFileName, cmakeLists, toolchainFile, toolchainFileName } from '../src/cmake'
import { checkCrtRedist, checkMsvcLibraries, checkSdkLibraries, checkWindowsAppRuntime, doctorExitCode, formatCheck } from '../src/doctor'
import { appManifest } from '../src/init'
import { appxManifest, CRT_FILES, crtFilesFor, foreignBinaries, missingCrtFiles, packageBaseName } from '../src/packaging'
import { missingHermesCompilersMessage } from '../src/hermesCompilers'
import { devEnvironmentCachePath, manifestForArch, withCommonControls } from '../src/prepare'
import { launchProblem } from '../src/runApp'
import { developerEnvironmentKey, vsDevCmdArguments } from '../src/toolchain'
import { crtDirectory } from '../src/vcRedist'

/** A minimal PE header: `MZ`, e_lfanew at 0x3C, `PE\0\0` and the machine field. */
function peFile(machine: number): Uint8Array {
  const bytes = new Uint8Array(0x100)
  bytes[0] = 0x4d
  bytes[1] = 0x5a
  const view = new DataView(bytes.buffer)
  view.setUint32(0x3c, 0x80, true)
  view.setUint32(0x80, 0x00004550, true)
  view.setUint16(0x84, machine, true)
  return bytes
}

/**
 * A PE32+ image with one section and a load config whose dynamic value relocation table holds one entry with
 * `symbol` (6: IMAGE_DYNAMIC_RELOCATION_ARM64X), as an ARM64X file has; `symbol` undefined leaves the table out, as
 * an ARM64EC file (an x64 header with hybrid metadata, no ARM64X relocations) has.
 */
function hybridPeFile(machine: number, symbol: number | undefined): Uint8Array {
  const bytes = new Uint8Array(0x600)
  const view = new DataView(bytes.buffer)
  bytes[0] = 0x4d
  bytes[1] = 0x5a
  const pe = 0x40
  view.setUint32(0x3c, pe, true)
  view.setUint32(pe, 0x00004550, true)
  view.setUint16(pe + 4, machine, true)
  view.setUint16(pe + 6, 1, true) // one section
  view.setUint16(pe + 20, 240, true) // PE32+ optional header size
  const optional = pe + 24
  view.setUint16(optional, 0x20b, true)
  view.setUint32(optional + 108, 16, true) // data directories
  view.setUint32(optional + 112 + 10 * 8, 0x1000, true) // load config RVA
  view.setUint32(optional + 112 + 10 * 8 + 4, 0x140, true)
  const section = optional + 240
  view.setUint32(section + 8, 0x1000, true) // virtual size
  view.setUint32(section + 12, 0x1000, true) // RVA
  view.setUint32(section + 16, 0x400, true) // raw size
  view.setUint32(section + 20, 0x200, true) // raw offset
  const config = 0x200
  view.setUint32(config, 0x140, true)
  view.setBigUint64(config + 200, 0x180001100n, true) // CHPEMetadataPointer: hybrid either way
  if (symbol !== undefined) {
    view.setUint32(config + 224, 0x200, true) // table offset in the section
    view.setUint16(config + 228, 1, true) // section 1
    const table = 0x200 + 0x200
    view.setUint32(table, 1, true) // version
    view.setUint32(table + 4, 12 + 8, true)
    view.setBigUint64(table + 8, BigInt(symbol), true)
    view.setUint32(table + 16, 8, true)
  }
  return bytes
}

describe('architectures', () => {
  test("reads the PC's architecture from PROCESSOR_ARCHITECTURE", () => {
    expect(archFromProcessorArchitecture('ARM64', 'x64')).toBe('arm64')
    expect(archFromProcessorArchitecture('AMD64', 'arm64')).toBe('x64')
    expect(archFromProcessorArchitecture(undefined, 'arm64')).toBe('arm64')
    expect(archFromProcessorArchitecture('x86', 'x64')).toBe('x64')
  })

  test('ARM64 Windows runs x64 apps, x64 Windows does not run ARM64 ones', () => {
    expect(runsOn('x64', 'x64')).toBe(true)
    expect(runsOn('arm64', 'arm64')).toBe(true)
    expect(runsOn('x64', 'arm64')).toBe(true)
    expect(runsOn('arm64', 'x64')).toBe(false)
    expect(launchProblem('arm64', 'x64', false)).toMatch(/runs only on ARM64 Windows, and this PC is x64.*build --arch arm64/)
    expect(launchProblem('arm64', 'x64', true)).toBeUndefined()
    expect(launchProblem('x64', 'arm64', false)).toBeUndefined()
  })

  test('reads the machine of a PE file', () => {
    expect(peMachine(peFile(0xaa64))).toBe(0xaa64)
    expect(peMachine(peFile(0x8664))).toBe(0x8664)
    expect(peMachine(new Uint8Array(0x100))).toBeUndefined()
    expect(peMachine(new TextEncoder().encode('MZ but short'))).toBeUndefined()
  })

  test('tells ARM64X files, which an ARM64 process loads, from ARM64EC and x64 ones', () => {
    expect(isArm64X(hybridPeFile(0xaa64, 6))).toBe(true)
    expect(isArm64X(hybridPeFile(0x8664, 6))).toBe(true)
    expect(isArm64X(hybridPeFile(0x8664, undefined))).toBe(false)
    expect(isArm64X(hybridPeFile(0xaa64, 3))).toBe(false)
    expect(isArm64X(peFile(0xaa64))).toBe(false)
    expect(isArm64X(hybridPeFile(0xaa64, 6).slice(0, 0x210))).toBe(false)
    expect(peLoadsAs(hybridPeFile(0x8664, 6), 'arm64')).toBe(true)
    expect(peLoadsAs(hybridPeFile(0x8664, 6), 'x64')).toBe(false)
    // ARM64EC (the ARM64 redist's vcruntime140_1.dll): not for an ARM64 process.
    expect(peLoadsAs(hybridPeFile(0x8664, undefined), 'arm64')).toBe(false)
    expect(peLoadsAs(peFile(0xaa64), 'arm64')).toBe(true)
    expect(peLoadsAs(peFile(0x8664), 'x64')).toBe(true)
  })

  test('ARM64 needs no vcruntime140_1.dll', () => {
    expect(crtFilesFor('x64')).toEqual(CRT_FILES)
    expect(crtFilesFor('arm64')).toEqual(CRT_FILES.filter((file) => file !== 'vcruntime140_1.dll'))
    expect(missingCrtFiles(crtFilesFor('arm64'), 'arm64')).toEqual([])
    expect(missingCrtFiles(crtFilesFor('arm64'), 'x64')).toEqual(['vcruntime140_1.dll'])
  })

  test('x64 keeps its folders, ARM64 gets its own', () => {
    const root = join('C:', 'app')
    expect(outputDirectoryFor(root, 'Debug', 'x64')).toBe(join(root, 'windows', 'build', 'Debug'))
    expect(outputDirectoryFor(root, 'Release', 'arm64')).toBe(join(root, 'windows', 'build', 'arm64', 'Release'))
    expect(executablePath(root, { name: 'App' }, 'Release', 'arm64')).toBe(join(root, 'windows', 'build', 'arm64', 'Release', 'App.exe'))
    expect(buildDirectoryName('Debug', 'x64')).toBe('debug')
    expect(buildDirectoryName('Release', 'arm64')).toBe('release-arm64')
    expect(outputStampPath(root, 'Release', 'arm64')).toBe(join(root, '.nitro', 'windows', 'build', 'release-arm64', 'nitro-output.json'))
    expect(devEnvironmentCachePath('stage', 'x64')).toBe(join('stage', 'devenv.json'))
    expect(devEnvironmentCachePath('stage', 'arm64')).toBe(join('stage', 'devenv-arm64.json'))
    expect(packageBaseName({ name: 'App', version: '1.2.3.0' }, 'arm64')).toBe('App-1.2.3.0-arm64')
    expect(packageBaseName({ name: 'App', version: '1.2.3.0' }, 'x64')).toBe('App-1.2.3.0-x64')
  })
})

describe('ARM64 toolchain', () => {
  test('VsDevCmd cross-compiles on x64 and builds natively on ARM64, each cached apart', () => {
    expect(vsDevCmdArguments('arm64', 'x64')).toBe('-arch=arm64 -host_arch=amd64 -no_logo')
    expect(vsDevCmdArguments('arm64', 'arm64')).toBe('-arch=arm64 -host_arch=arm64 -no_logo')
    expect(vsDevCmdArguments('x64', 'x64')).toBe('-arch=amd64 -host_arch=amd64 -no_logo')
    const vs = { installationPath: 'C:\\VS', installationVersion: '17.14' }
    expect(developerEnvironmentKey(vs, 'PATH', 'arm64', 'x64')).not.toBe(developerEnvironmentKey(vs, 'PATH', 'x64', 'x64'))
  })

  test('the ARM64 toolchain file targets aarch64 as a cross-compile, the x64 one x86_64 with no CMAKE_SYSTEM_PROCESSOR', () => {
    const sdk = { root: 'C:\\Kits\\10\\', version: '10.0.26100.0' }
    const arm64 = toolchainFile('C:\\VS\\VC\\Tools\\Llvm\\x64\\bin', sdk, 'arm64')
    expect(arm64).toContain('set(CMAKE_C_COMPILER_TARGET aarch64-pc-windows-msvc)')
    expect(arm64).toContain('set(CMAKE_CXX_COMPILER_TARGET aarch64-pc-windows-msvc)')
    expect(arm64).toContain('set(CMAKE_SYSTEM_PROCESSOR ARM64)')
    expect(arm64).toContain('set(NITRO_WINDOWS_ARCH arm64)')
    const x64 = toolchainFile('C:\\VS\\VC\\Tools\\Llvm\\x64\\bin', sdk, 'x64')
    expect(x64).toContain('set(CMAKE_C_COMPILER_TARGET x86_64-pc-windows-msvc)')
    expect(x64).not.toContain('CMAKE_SYSTEM_PROCESSOR')
    expect(toolchainFileName('x64')).toBe('toolchain-clang.cmake')
    expect(toolchainFileName('arm64')).toBe('toolchain-clang-arm64.cmake')
    const options = {
      cmake: 'cmake',
      stageRoot: 'stage',
      buildDirectory: 'build',
      configuration: 'Release' as const,
      ninja: 'ninja',
      python: 'python',
      outputDirectory: 'out',
      bundleFile: 'main.hbc',
    }
    expect(configureCommand({ ...options, arch: 'arm64' })).toContain(`-DCMAKE_TOOLCHAIN_FILE=${join('stage', 'toolchain-clang-arm64.cmake')}`)
  })

  test("the CMake project takes the Windows App SDK's files and the app manifest for the toolchain's architecture", () => {
    const lists = cmakeLists({ executableName: 'App', coreVersion: '0.8.0', modules: [{ lib: 'NitroUICore', namespace: 'core' }, { lib: 'NitroUIRenderer', namespace: 'renderer' }] })
    expect(lists).toContain('lib/native/${NITRO_WINDOWS_ARCH}/Microsoft.WindowsAppRuntime.Bootstrap.lib')
    expect(lists).toContain('runtimes/win-${NITRO_WINDOWS_ARCH}/native/Microsoft.WindowsAppRuntime.Bootstrap.dll')
    expect(lists).toContain('"${NITRO_GENERATED}/${NITRO_APP_MANIFEST}"')
    expect(lists).toContain('set(NITRO_APP_MANIFEST "app-arm64.manifest")')
    expect(lists).not.toMatch(/win-x64|native\/x64/)
    expect(appManifestFileName('arm64')).toBe('app-arm64.manifest')
  })

  test("an ARM64 app manifest names arm64 in its own identity only", () => {
    const manifest = appManifest('com.example.app', '1.0.0.0')
    const arm64 = manifestForArch(manifest, 'arm64')
    expect(arm64).toContain('processorArchitecture="arm64"')
    expect(arm64).not.toContain('processorArchitecture="amd64"')
    expect(manifestForArch(manifest, 'x64')).toBe(manifest)
    const dependencyFirst = `<assembly><dependency><dependentAssembly><assemblyIdentity name="Microsoft.Windows.Common-Controls" processorArchitecture="*"/></dependentAssembly></dependency></assembly>`
    expect(manifestForArch(dependencyFirst, 'arm64')).toBe(dependencyFirst)
    const withDependency = `<assembly><assemblyIdentity name="App" processorArchitecture='amd64'/><dependency><dependentAssembly><assemblyIdentity name="Common-Controls" processorArchitecture="*"/></dependentAssembly></dependency></assembly>`
    expect(manifestForArch(withDependency, 'arm64')).toBe(withDependency.replace(`'amd64'`, `'arm64'`))
  })

  test('stages Common Controls v6 for task dialogs once, preserving custom dependencies', () => {
    const original = appManifest('com.example.app', '1.0.0.0')
    const staged = withCommonControls(original)
    expect(staged).toContain('name="Microsoft.Windows.Common-Controls" version="6.0.0.0" processorArchitecture="*"')
    expect(manifestForArch(staged, 'arm64')).toContain('processorArchitecture="*"')
    expect(withCommonControls(staged)).toBe(staged)
    const custom = staged.replace('name="Microsoft.Windows.Common-Controls"', "name = 'microsoft.windows.common-controls'\n")
    expect(withCommonControls(custom)).toBe(custom)
    const commented = staged.replace('<dependency>', '<!-- <dependency>').replace('</dependency>', '</dependency> -->')
    expect(withCommonControls(commented)).toContain('</dependency> -->\n  <dependency>')
    expect(() => withCommonControls(staged.replace('6.0.0.0', '5.0.0.0'))).toThrow('6.0.0.0')
  })

  test('tells an ARM64 PC how to get the x64 Hermes compilers', () => {
    expect(missingHermesCompilersMessage('arm64')).toContain('bun install --cpu="*"')
    expect(missingHermesCompilersMessage('x64')).toContain('run `bun install` on this machine')
  })
})

describe('ARM64 packaging', () => {
  test('an ARM64 MSIX says so', () => {
    const config = { appId: 'com.example.app', publisher: 'CN=Example', version: '1.0.0.0', displayName: 'App', name: 'App', minimumWindows: '10.0.19041.0' }
    expect(appxManifest({ config: config, servers: [], arch: 'arm64' })).toContain('ProcessorArchitecture="arm64"')
    expect(appxManifest({ config: config, servers: [], arch: 'x64' })).toContain('ProcessorArchitecture="x64"')
  })

  test('finds binaries of another architecture in a layout', async () => {
    const layout = await mkdtemp(join(tmpdir(), 'nitro-ui-windows-arch-'))
    try {
      await mkdir(join(layout, 'sub'))
      await writeFile(join(layout, 'App.exe'), peFile(0xaa64))
      await writeFile(join(layout, 'sub', 'Good.dll'), peFile(0xaa64))
      await writeFile(join(layout, 'Bad.dll'), peFile(0x8664))
      await writeFile(join(layout, 'Hybrid.dll'), hybridPeFile(0x8664, 6))
      await writeFile(join(layout, 'Ec.dll'), hybridPeFile(0x8664, undefined))
      await writeFile(join(layout, 'Fake.dll'), 'not a PE file, long enough to have a header....................................')
      await writeFile(join(layout, 'resources.pri'), 'not checked')
      expect(await foreignBinaries(layout, 'arm64')).toEqual([
        { file: 'Bad.dll', machine: 'x64' },
        { file: 'Ec.dll', machine: 'x64' },
        { file: 'Fake.dll', machine: 'not a PE file' },
      ])
      expect(await foreignBinaries(layout, 'x64')).toEqual([
        { file: 'App.exe', machine: 'arm64' },
        { file: 'Fake.dll', machine: 'not a PE file' },
        { file: 'Hybrid.dll', machine: 'x64, ARM64X' },
        { file: join('sub', 'Good.dll'), machine: 'arm64' },
      ])
    } finally {
      await rm(layout, { recursive: true, force: true })
    }
  })

  test("takes the C++ runtime from the redist's arm64 folder", async () => {
    const redist = await mkdtemp(join(tmpdir(), 'nitro-ui-windows-redist-'))
    try {
      await mkdir(join(redist, 'x64', 'Microsoft.VC143.CRT'), { recursive: true })
      await mkdir(join(redist, 'arm64', 'Microsoft.VC143.CRT'), { recursive: true })
      expect(await crtDirectory(redist, 'arm64')).toBe(join(redist, 'arm64', 'Microsoft.VC143.CRT'))
      expect(await crtDirectory(redist, 'x64')).toBe(join(redist, 'x64', 'Microsoft.VC143.CRT'))
      await rm(join(redist, 'arm64'), { recursive: true })
      expect(await crtDirectory(redist, 'arm64')).toBeUndefined()
    } finally {
      await rm(redist, { recursive: true, force: true })
    }
  })
})

describe('doctor and ARM64', () => {
  const vs = { installationPath: 'C:\\VS', installationVersion: '17.14.37906.3', displayName: 'Visual Studio Build Tools 2022' }

  test("the PC's own architecture's libraries are required, the other's are a note", () => {
    expect(checkMsvcLibraries('arm64', vs, 'C:\\VS\\VC\\Tools\\MSVC\\14.44.35207\\lib\\arm64', false)).toMatchObject({ name: 'MSVC ARM64 build tools', status: 'pass' })
    const missing = checkMsvcLibraries('arm64', undefined, undefined, false)
    expect(missing).toMatchObject({ status: 'info', detail: expect.stringContaining('only `--arch arm64` builds need it') })
    expect(missing.fix).toContain('Microsoft.VisualStudio.Component.VC.Tools.ARM64')
    expect(checkMsvcLibraries('arm64', undefined, undefined, true).status).toBe('fail')
    expect(checkMsvcLibraries('x64', vs, undefined, true)).toMatchObject({ name: 'MSVC x64 build tools', status: 'fail' })
    expect(checkSdkLibraries('arm64', ['10.0.26100.0'], 'C:\\Kits')).toMatchObject({ status: 'pass', detail: 'C:\\Kits\\Lib\\10.0.26100.0\\um\\arm64' })
    expect(checkSdkLibraries('arm64', [], 'C:\\Kits').status).toBe('info')
    expect(checkCrtRedist('C:\\Redist', undefined, 'arm64', false)).toMatchObject({ name: 'C++ runtime redist (arm64)', status: 'info' })
    expect(checkCrtRedist('C:\\Redist', undefined, 'x64')).toMatchObject({ name: 'C++ runtime redist', status: 'warn' })
  })

  test('a note neither fails nor warns', () => {
    const note = checkSdkLibraries('arm64', [], 'C:\\Kits')
    expect(formatCheck(note)).toStartWith('INFO  Windows SDK ARM64 libraries: ')
    expect(doctorExitCode([note])).toBe(0)
  })

  test("checks the Windows App Runtime for the PC's architecture", () => {
    const packages = [{ name: 'Microsoft.WindowsAppRuntime.2', version: '2.7.2.0', architecture: 'Arm64' }]
    expect(checkWindowsAppRuntime(packages, '2.7.2', 'arm64')).toMatchObject({ status: 'pass', detail: 'Microsoft.WindowsAppRuntime.2 2.7.2.0 (arm64)' })
    expect(checkWindowsAppRuntime(packages, '2.7.2', 'x64').status).toBe('warn')
  })
})
