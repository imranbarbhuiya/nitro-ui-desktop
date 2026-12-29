import { describe, expect, test } from 'bun:test'
import {
  checkAutocrlf,
  checkBun,
  checkClang,
  checkCMake,
  checkLongPaths,
  checkNinja,
  checkCrtRedist,
  checkPackagingTools,
  checkPython,
  checkWindowsAppRuntime,
  checkWindowsSdk,
  doctorExitCode,
  formatCheck,
  parseAppxPackages,
  windowsAppRuntimePackageName,
} from '../src/doctor'
import {
  compareVersions,
  defaultJobs,
  isStorePythonAlias,
  llvmBinDirectory,
  parseClangVersion,
  parseRegQuery,
  parseSetOutput,
  parseVswhere,
  prependPath,
  vswhereArguments,
} from '../src/toolchain'

const clangOutput = `clang version 19.1.5
Target: x86_64-pc-windows-msvc
Thread model: posix
InstalledDir: C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Tools\\Llvm\\x64\\bin
`

describe('toolchain output parsing', () => {
  test('reads vswhere JSON, newest complete instance first', async () => {
    const output = JSON.stringify([
      { installationPath: 'C:\\VS\\2019', installationVersion: '16.11.5', displayName: 'Build Tools 2019' },
      { installationPath: 'C:\\VS\\Broken', installationVersion: '17.15.0', isComplete: false },
      { installationPath: 'C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools', installationVersion: '17.14.37906.3', displayName: 'Visual Studio Build Tools 2022' },
    ])
    const instances = parseVswhere(output)
    expect(instances.map((instance) => instance.installationVersion)).toEqual(['17.14.37906.3', '16.11.5'])
    expect(await llvmBinDirectory(instances[0]!, 'x64')).toBe('C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Tools\\Llvm\\x64\\bin')
    expect(parseVswhere('')).toEqual([])
    expect(vswhereArguments(['A', 'B'])).toEqual(['-products', '*', '-requires', 'A', '-requires', 'B', '-format', 'json', '-utf8'])
  })

  test('reads clang versions', () => {
    expect(parseClangVersion(clangOutput)).toEqual({ parts: [19, 1, 5], raw: '19.1.5', major: 19 })
    expect(parseClangVersion('LLD 19.1.5')).toBeUndefined()
  })

  test('reads registry values', () => {
    const output = `
HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Control\\FileSystem
    LongPathsEnabled    REG_DWORD    0x1

`
    expect(parseRegQuery(output, 'LongPathsEnabled')).toBe(1)
    expect(parseRegQuery('    KitsRoot10    REG_SZ    C:\\Program Files (x86)\\Windows Kits\\10\\\r\n', 'KitsRoot10')).toBe('C:\\Program Files (x86)\\Windows Kits\\10\\')
    expect(parseRegQuery(output, 'Missing')).toBeUndefined()
  })

  test("reads the developer environment from `set` and keeps Windows' PATH key", () => {
    const environment = parseSetOutput('=C:=C:\\\r\nPath=C:\\Windows\r\nINCLUDE=C:\\VS\\include;C:\\Kits\\include\r\nnot a variable\r\n')
    expect(environment).toEqual({ Path: 'C:\\Windows', INCLUDE: 'C:\\VS\\include;C:\\Kits\\include' })
    expect(prependPath(environment, ['C:\\LLVM\\bin'])).toEqual({ Path: 'C:\\LLVM\\bin;C:\\Windows', INCLUDE: environment.INCLUDE! })
  })

  test('compares versions part by part', () => {
    expect(compareVersions('10.0.26100.0', '10.0.22621.0')).toBeGreaterThan(0)
    expect(compareVersions('2.7.2.0', '2.7.2')).toBe(0)
    expect(compareVersions('1.4.3', '1.4.4')).toBeLessThan(0)
  })

  test('recognizes the Store Python alias', () => {
    expect(isStorePythonAlias('C:\\Users\\Dev\\AppData\\Local\\Microsoft\\WindowsApps\\python.exe')).toBe(true)
    expect(isStorePythonAlias('C:\\Program Files\\Python314\\python.exe')).toBe(false)
  })

  test('limits parallel jobs by memory', () => {
    expect(defaultJobs(16, 16 * 1024 ** 3)).toBe(6)
    expect(defaultJobs(4, 64 * 1024 ** 3)).toBe(4)
    expect(defaultJobs(8, 1024 ** 3)).toBe(1)
  })
})

describe('checks', () => {
  test('pass and fail clang on its version', () => {
    expect(checkClang('clang', clangOutput, 'clang.exe').status).toBe('pass')
    expect(checkClang('clang', 'clang version 17.0.3', 'clang.exe').status).toBe('fail')
    const missing = checkClang('clang++', undefined, 'C:\\LLVM\\clang++.exe')
    expect(missing.status).toBe('fail')
    expect(missing.fix).toContain('Visual Studio Installer')
  })

  test('check CMake, Ninja, and Python', () => {
    expect(checkCMake('cmake version 4.4.4\n\nCMake suite maintained...', 'cmake.exe').detail).toBe('4.4.4 (cmake.exe)')
    expect(checkCMake('cmake version 3.20.0', 'cmake.exe').status).toBe('fail')
    expect(checkCMake(undefined, undefined).status).toBe('fail')
    expect(checkNinja('1.13.2\n', 'ninja.exe').status).toBe('pass')
    expect(checkNinja('ninja: unknown', 'ninja.exe').status).toBe('fail')
    expect(checkPython('Python 3.14.10', 'python.exe').status).toBe('pass')
    expect(checkPython('Python 2.7.18', 'python.exe').status).toBe('fail')
  })

  test('check the Windows SDK and Bun versions', () => {
    expect(checkWindowsSdk(['10.0.26100.0', '10.0.19041.0'], 'C:\\Kits').detail).toBe('10.0.26100.0')
    expect(checkWindowsSdk(['10.0.19041.0'], 'C:\\Kits').status).toBe('fail')
    expect(checkWindowsSdk([], 'C:\\Kits').status).toBe('fail')
    expect(checkBun('1.4.4').status).toBe('pass')
    expect(checkBun('1.3.9').status).toBe('fail')
  })

  test('read the Windows App Runtime from Get-AppxPackage', () => {
    const packages = parseAppxPackages('Microsoft.WindowsAppRuntime.2|2.7.2.0|X64\r\nMicrosoft.WindowsAppRuntime.2|2.7.2.0|X86\r\nbroken line\r\n')
    expect(packages).toHaveLength(2)
    expect(windowsAppRuntimePackageName('2.7.2')).toBe('Microsoft.WindowsAppRuntime.2')
    expect(windowsAppRuntimePackageName('1.6.3')).toBe('Microsoft.WindowsAppRuntime.1.6')
    expect(checkWindowsAppRuntime(packages, '2.7.2', 'x64').status).toBe('pass')
    expect(checkWindowsAppRuntime(packages, '2.8.0', 'x64').status).toBe('warn')
    expect(checkWindowsAppRuntime(packages.filter((item) => item.architecture === 'X86'), '2.7.2', 'x64').status).toBe('warn')
  })

  test('warns, without failing, when a Windows SDK packaging tool is missing', () => {
    const all = ['makeappx.exe', 'makepri.exe', 'mt.exe', 'signtool.exe']
    expect(checkPackagingTools('C:\\Kits\\bin\\10.0.26100.0\\x64', all).status).toBe('pass')
    const missing = checkPackagingTools('C:\\Kits\\bin\\10.0.26100.0\\x64', ['mt.exe'])
    expect(missing).toMatchObject({ status: 'warn', detail: 'makeappx.exe, makepri.exe, signtool.exe not in C:\\Kits\\bin\\10.0.26100.0\\x64' })
    expect(checkPackagingTools(undefined, []).status).toBe('warn')
  })

  test('warns, without failing, when Visual Studio has no C++ runtime redist to package', () => {
    const redist = 'C:\\VS\\VC\\Redist\\MSVC\\14.50.35710'
    expect(checkCrtRedist(redist, `${redist}\\x64\\Microsoft.VC145.CRT`, 'x64')).toMatchObject({ status: 'pass', detail: `${redist}\\x64\\Microsoft.VC145.CRT` })
    expect(checkCrtRedist(redist, undefined, 'x64')).toMatchObject({ status: 'warn', detail: `no Microsoft.VC*.CRT folder in ${redist}\\x64` })
    expect(checkCrtRedist(undefined, undefined, 'x64').status).toBe('warn')
  })

  test('warn about settings that bite later', () => {
    expect(checkLongPaths(1).status).toBe('pass')
    expect(checkLongPaths(0).status).toBe('warn')
    expect(checkLongPaths(undefined).status).toBe('warn')
    expect(checkAutocrlf('true\n').status).toBe('warn')
    expect(checkAutocrlf('input').status).toBe('pass')
    expect(checkAutocrlf('').detail).toBe('unset (false)')
  })

  test('print one line per check and fail only on failures', () => {
    const warning = checkLongPaths(0)
    expect(formatCheck(checkBun('1.4.4'))).toBe('PASS  Bun: 1.4.4')
    expect(formatCheck(warning)).toBe(`WARN  Long paths: ${warning.detail}\n      ${warning.fix}`)
    expect(doctorExitCode([checkBun('1.4.4'), warning])).toBe(0)
    expect(doctorExitCode([checkBun('1.4.4'), checkBun('1.0.0')])).toBe(1)
  })
})
