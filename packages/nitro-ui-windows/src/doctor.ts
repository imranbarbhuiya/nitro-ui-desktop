import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { release, tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import { fileExists } from '#tooling/files'
import { runCapture } from '#tooling/run'
import {
  compareVersions,
  findOnPath,
  findPython,
  findVisualStudio,
  installedWindowsSdks,
  llvmBinDirectory,
  MINIMUM_CLANG_MAJOR,
  MINIMUM_CMAKE,
  MINIMUM_WINDOWS_SDK_BUILD,
  parseClangVersion,
  parseCMakeVersion,
  parseNinjaVersion,
  parsePythonVersion,
  readRegistryValue,
  VS_CLANG_COMPONENT,
  VS_CPP_COMPONENT,
  windowsKitsRoot,
} from './toolchain'
import { crtDirectory, visualStudioRedistDirectory } from './vcRedist'
import { WINDOWS_APP_SDK_VERSION } from './windowsAppSdk'

export const MINIMUM_BUN = '1.4.4'

/** `fail` stops builds; `warn` works today but will bite later (or in some apps). */
export type CheckStatus = 'pass' | 'warn' | 'fail'

export interface CheckResult {
  name: string
  status: CheckStatus
  detail: string
  /** What to do about a warning or failure. */
  fix?: string
}

export function formatCheck(check: CheckResult): string {
  const label = check.status === 'pass' ? 'PASS' : check.status === 'warn' ? 'WARN' : 'FAIL'
  const line = `${label}  ${check.name}: ${check.detail}`
  return check.fix === undefined || check.status === 'pass' ? line : `${line}\n      ${check.fix}`
}

/** 1 when any check failed, otherwise 0. Warnings don't fail. */
export function doctorExitCode(checks: readonly CheckResult[]): number {
  return checks.some((check) => check.status === 'fail') ? 1 : 0
}

/** `Name|Version|Architecture` lines, as the runtime check prints them from `Get-AppxPackage`. */
export function parseAppxPackages(output: string): { name: string; version: string; architecture: string }[] {
  return output
    .split(/\r?\n/)
    .map((line) => line.trim().split('|'))
    .filter((parts): parts is [string, string, string] => parts.length === 3 && parts.every((part) => part !== ''))
    .map(([name, version, architecture]) => ({ name: name, version: version, architecture: architecture }))
}

/** The Windows App Runtime framework package name for a release: `Microsoft.WindowsAppRuntime.2` for 2.x, `...1.6` for 1.6. */
export function windowsAppRuntimePackageName(sdkVersion: string): string {
  const [major, minor] = sdkVersion.split('.')
  return major === '1' ? `Microsoft.WindowsAppRuntime.1.${minor ?? '0'}` : `Microsoft.WindowsAppRuntime.${major ?? sdkVersion}`
}

/** Whether an installed x64 runtime is at least the SDK release (the runtime's version is `<major>.<minor>.<patch>.0` for 2.x). */
export function checkWindowsAppRuntime(
  packages: readonly { name: string; version: string; architecture: string }[],
  sdkVersion: string = WINDOWS_APP_SDK_VERSION,
): CheckResult {
  const name = windowsAppRuntimePackageName(sdkVersion)
  const x64 = packages.filter((item) => item.name === name && item.architecture.toLowerCase() === 'x64')
  const newest = x64.map((item) => item.version).sort((a, b) => compareVersions(b, a))[0]
  const fix = `Install the Windows App SDK ${sdkVersion} runtime (x64) from https://learn.microsoft.com/windows/apps/windows-app-sdk/downloads.`
  if (newest === undefined) {
    return {
      name: 'Windows App SDK runtime',
      status: 'warn',
      detail: `${name} (x64) is not installed; dev builds can't start their window without it (packaged apps carry their own)`,
      fix: fix,
    }
  }
  if (compareVersions(newest, sdkVersion) < 0) {
    return { name: 'Windows App SDK runtime', status: 'warn', detail: `${name} ${newest} is older than ${sdkVersion}`, fix: fix }
  }
  return { name: 'Windows App SDK runtime', status: 'pass', detail: `${name} ${newest} (x64)` }
}

/** The Windows SDK tools `package` runs, from the SDK's x64 bin folder. */
export const PACKAGING_TOOLS = ['makeappx.exe', 'makepri.exe', 'mt.exe', 'signtool.exe'] as const

export function checkPackagingTools(binDirectory: string | undefined, present: readonly string[]): CheckResult {
  const missing = PACKAGING_TOOLS.filter((tool) => present.includes(tool) === false)
  if (binDirectory === undefined || missing.length > 0) {
    return {
      name: 'Packaging tools',
      status: 'warn',
      detail: binDirectory === undefined ? 'no Windows SDK to take them from' : `${missing.join(', ')} not in ${binDirectory}`,
      fix: '`nitro-ui-windows package` needs them. Install the Windows SDK with "Windows SDK Signing Tools for Desktop Apps" and "Windows App Certification Kit".',
    }
  }
  return { name: 'Packaging tools', status: 'pass', detail: `${PACKAGING_TOOLS.join(', ')} (${binDirectory})` }
}

/** The C++ runtime DLLs `package` puts next to the app, from Visual Studio's redist folder. */
export function checkCrtRedist(redistDirectory: string | undefined, crt: string | undefined): CheckResult {
  if (crt !== undefined) return { name: 'C++ runtime redist', status: 'pass', detail: crt }
  return {
    name: 'C++ runtime redist',
    status: 'warn',
    detail: redistDirectory === undefined ? 'no VC\\Redist\\MSVC folder in Visual Studio' : `no Microsoft.VC*.CRT folder in ${win32.join(redistDirectory, 'x64')}`,
    fix: '`nitro-ui-windows package` copies the C++ runtime DLLs from it. Add "C++ x64/x86 build tools" (with its redistributables) in the Visual Studio Installer.',
  }
}

export function checkClang(name: string, output: string | undefined, path: string): CheckResult {
  if (output === undefined) {
    return {
      name: name,
      status: 'fail',
      detail: `not found at ${path}`,
      fix: `Add "C++ Clang Compiler for Windows" (${VS_CLANG_COMPONENT}) in the Visual Studio Installer.`,
    }
  }
  const version = parseClangVersion(output)
  if (version === undefined) return { name: name, status: 'fail', detail: `could not read the version from ${path}` }
  if (version.major < MINIMUM_CLANG_MAJOR) {
    return { name: name, status: 'fail', detail: `${version.raw} is older than ${MINIMUM_CLANG_MAJOR}`, fix: 'Update Visual Studio to 17.14 or newer.' }
  }
  return { name: name, status: 'pass', detail: `${version.raw} (${path})` }
}

export function checkCMake(output: string | undefined, path: string | undefined): CheckResult {
  const fix = 'Install CMake 3.29+ (`winget install Kitware.CMake`) or the "C++ CMake tools for Windows" Visual Studio component.'
  if (output === undefined || path === undefined) return { name: 'CMake', status: 'fail', detail: 'not found on PATH or in Visual Studio', fix: fix }
  const version = parseCMakeVersion(output)
  if (version === undefined) return { name: 'CMake', status: 'fail', detail: `could not read the version from ${path}`, fix: fix }
  if (compareVersions(version.raw, MINIMUM_CMAKE) < 0) {
    return { name: 'CMake', status: 'fail', detail: `${version.raw} is older than ${MINIMUM_CMAKE}`, fix: fix }
  }
  return { name: 'CMake', status: 'pass', detail: `${version.raw} (${path})` }
}

export function checkNinja(output: string | undefined, path: string | undefined): CheckResult {
  const fix = 'Install Ninja (`winget install Ninja-build.Ninja`) or the "C++ CMake tools for Windows" Visual Studio component.'
  if (output === undefined || path === undefined) return { name: 'Ninja', status: 'fail', detail: 'not found on PATH or in Visual Studio', fix: fix }
  const version = parseNinjaVersion(output)
  if (version === undefined) return { name: 'Ninja', status: 'fail', detail: `could not read the version from ${path}`, fix: fix }
  return { name: 'Ninja', status: 'pass', detail: `${version.raw} (${path})` }
}

export function checkPython(output: string | undefined, path: string | undefined): CheckResult {
  const fix = 'Install Python 3 (`winget install Python.Python.3.12`); Hermes\' CMake configure step runs it. The Microsoft Store alias does not count.'
  if (output === undefined || path === undefined) return { name: 'Python', status: 'fail', detail: 'no Python 3 on PATH', fix: fix }
  const version = parsePythonVersion(output)
  if (version === undefined || (version.parts[0] ?? 0) < 3) return { name: 'Python', status: 'fail', detail: `${path} is not Python 3`, fix: fix }
  return { name: 'Python', status: 'pass', detail: `${version.raw} (${path})` }
}

export function checkWindowsSdk(versions: readonly string[], kitsRoot: string): CheckResult {
  const fix = `Install a Windows 11 SDK (10.0.${MINIMUM_WINDOWS_SDK_BUILD}.0 or newer) in the Visual Studio Installer.`
  const newest = versions[0]
  if (newest === undefined) return { name: 'Windows SDK', status: 'fail', detail: `no complete Windows 10/11 SDK in ${kitsRoot}`, fix: fix }
  const build = Number(newest.split('.')[2])
  if (build < MINIMUM_WINDOWS_SDK_BUILD) return { name: 'Windows SDK', status: 'fail', detail: `${newest} is too old`, fix: fix }
  return { name: 'Windows SDK', status: 'pass', detail: newest }
}

export function checkBun(version: string): CheckResult {
  if (compareVersions(version, MINIMUM_BUN) < 0) {
    return { name: 'Bun', status: 'fail', detail: `${version} is older than ${MINIMUM_BUN}`, fix: 'Run `bun upgrade`.' }
  }
  return { name: 'Bun', status: 'pass', detail: version }
}

export function checkLongPaths(value: string | number | undefined): CheckResult {
  if (value === 1) return { name: 'Long paths', status: 'pass', detail: 'enabled' }
  return {
    name: 'Long paths',
    status: 'warn',
    detail: 'disabled: builds fail once a path passes 260 characters (deep app directories, long package names)',
    fix: 'Enable "Enable Win32 long paths" (HKLM\\SYSTEM\\CurrentControlSet\\Control\\FileSystem LongPathsEnabled=1) and restart your terminal.',
  }
}

export function checkDeveloperMode(value: string | number | undefined): CheckResult {
  if (value === 1) return { name: 'Developer Mode', status: 'pass', detail: 'on' }
  return {
    name: 'Developer Mode',
    status: 'warn',
    detail: 'off: registering a packaged app for local testing will need it',
    fix: 'Turn on Settings > System > For developers > Developer Mode.',
  }
}

export function checkSymlinks(canCreate: boolean): CheckResult {
  if (canCreate) return { name: 'Symbolic links', status: 'pass', detail: 'this user can create them' }
  return {
    name: 'Symbolic links',
    status: 'warn',
    detail: 'this user cannot create them. prepare uses junctions, which need no privilege, but some npm packages expect symlinks',
    fix: 'Turn on Developer Mode, or run from an elevated terminal.',
  }
}

/** `git config core.autocrlf` output (empty when unset). */
export function checkAutocrlf(value: string | undefined): CheckResult {
  const setting = value?.trim().toLowerCase() ?? ''
  if (setting === 'true') {
    return {
      name: 'git core.autocrlf',
      status: 'warn',
      detail: 'true: checkouts get CRLF line endings, which break shell scripts and change files hashed for codegen',
      fix: 'Run `git config core.autocrlf false` (or `input`) in the app repository and check it out again.',
    }
  }
  return { name: 'git core.autocrlf', status: 'pass', detail: setting === '' ? 'unset (false)' : setting }
}

async function versionOutput(command: string[]): Promise<string | undefined> {
  try {
    const result = await runCapture(command, { cwd: tmpdir() })
    return result.exitCode === 0 ? `${result.stdout}\n${result.stderr}` : undefined
  } catch {
    return undefined
  }
}

async function canCreateSymlinks(): Promise<boolean> {
  const directory = await mkdtemp(join(tmpdir(), 'nitro-ui-windows-doctor-'))
  try {
    await writeFile(join(directory, 'target'), '')
    await symlink(join(directory, 'target'), join(directory, 'link'), 'file')
    return true
  } catch {
    return false
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

/** Runs every check on this machine. `root` is the app directory, for `core.autocrlf`. */
export async function runDoctorChecks(root: string): Promise<CheckResult[]> {
  if (process.platform !== 'win32') {
    return [{ name: 'Windows', status: 'fail', detail: `this is ${process.platform}`, fix: 'Run nitro-ui-windows on Windows 10 or 11 (x64).' }]
  }
  const checks: CheckResult[] = []
  checks.push(
    process.arch === 'x64'
      ? { name: 'Windows', status: 'pass', detail: `${release()} x64` }
      : { name: 'Windows', status: 'fail', detail: `${process.arch} is not supported yet`, fix: 'Use an x64 machine; arm64 hosts come later.' },
  )

  const visualStudio = await findVisualStudio([VS_CPP_COMPONENT])
  if (visualStudio === undefined) {
    checks.push({
      name: 'Visual Studio Build Tools',
      status: 'fail',
      detail: `no Visual Studio 2022 or 2026 instance with ${VS_CPP_COMPONENT}`,
      fix: 'Install Visual Studio 2022 (17.14+) or 2026 Build Tools with "Desktop development with C++" and "C++ Clang Compiler for Windows".',
    })
  } else {
    checks.push({
      name: 'Visual Studio Build Tools',
      status: compareVersions(visualStudio.installationVersion, '17.0') >= 0 ? 'pass' : 'fail',
      detail: `${visualStudio.displayName} ${visualStudio.installationVersion} (${visualStudio.installationPath})`,
    })
    const llvmBin = llvmBinDirectory(visualStudio)
    for (const tool of ['clang', 'clang++']) {
      const path = join(llvmBin, `${tool}.exe`)
      const output = (await fileExists(path)) ? await versionOutput([path, '--version']) : undefined
      checks.push(checkClang(tool, output, path))
    }
    const lld = join(llvmBin, 'lld-link.exe')
    checks.push(
      (await fileExists(lld))
        ? { name: 'lld-link', status: 'pass', detail: lld }
        : { name: 'lld-link', status: 'fail', detail: `not found at ${lld}`, fix: `Add "C++ Clang Compiler for Windows" (${VS_CLANG_COMPONENT}) in the Visual Studio Installer.` },
    )
    const redist = await visualStudioRedistDirectory(visualStudio.installationPath)
    checks.push(checkCrtRedist(redist, redist === undefined ? undefined : await crtDirectory(redist)))
  }

  // CMake and Ninja from PATH, then the copies Visual Studio's "C++ CMake tools" component installs.
  const vsCMakeDirectory = visualStudio === undefined
    ? undefined
    : join(visualStudio.installationPath, 'Common7', 'IDE', 'CommonExtensions', 'Microsoft', 'CMake')
  const searchPath = { PATH: [process.env.PATH ?? process.env.Path ?? '', vsCMakeDirectory === undefined ? '' : `${join(vsCMakeDirectory, 'CMake', 'bin')};${join(vsCMakeDirectory, 'Ninja')}`].join(';') }
  const cmake = findOnPath('cmake', searchPath)
  checks.push(checkCMake(cmake === undefined ? undefined : await versionOutput([cmake, '--version']), cmake))
  const ninja = findOnPath('ninja', searchPath)
  checks.push(checkNinja(ninja === undefined ? undefined : await versionOutput([ninja, '--version']), ninja))

  const python = findPython({ PATH: process.env.PATH ?? process.env.Path ?? '' })
  checks.push(checkPython(python === undefined ? undefined : await versionOutput([python, '--version']), python))

  const kitsRoot = await windowsKitsRoot()
  const sdks = await installedWindowsSdks(kitsRoot)
  checks.push(checkWindowsSdk(sdks, kitsRoot))
  const sdkBin = sdks[0] === undefined ? undefined : join(kitsRoot, 'bin', sdks[0], 'x64')
  const sdkTools: string[] = []
  for (const tool of PACKAGING_TOOLS) if (sdkBin !== undefined && (await fileExists(join(sdkBin, tool)))) sdkTools.push(tool)
  checks.push(checkPackagingTools(sdkBin, sdkTools))

  const runtimes = (await versionOutput([
    'powershell.exe',
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    `Get-AppxPackage -Name 'Microsoft.WindowsAppRuntime.*' | ForEach-Object { "$($_.Name)|$($_.Version)|$($_.Architecture)" }`,
  ])) ?? ''
  checks.push(checkWindowsAppRuntime(parseAppxPackages(runtimes)))

  checks.push(checkLongPaths(await readRegistryValue('HKLM\\SYSTEM\\CurrentControlSet\\Control\\FileSystem', 'LongPathsEnabled')))
  checks.push(checkDeveloperMode(await readRegistryValue('HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\AppModelUnlock', 'AllowDevelopmentWithoutDevLicense')))
  checks.push(checkSymlinks(await canCreateSymlinks()))
  checks.push(checkBun(Bun.version))

  const autocrlf = await runCapture(['git', 'config', '--get', 'core.autocrlf'], { cwd: root }).catch(() => undefined)
  checks.push(checkAutocrlf(autocrlf?.exitCode === 0 ? autocrlf.stdout : ''))
  return checks
}

export async function doctor(root: string): Promise<number> {
  const checks = await runDoctorChecks(root)
  for (const check of checks) console.log(formatCheck(check))
  const failed = checks.filter((check) => check.status === 'fail').length
  const warned = checks.filter((check) => check.status === 'warn').length
  console.log(failed === 0 ? `\nReady to build${warned > 0 ? ` (${warned} warning${warned === 1 ? '' : 's'})` : ''}.` : `\n${failed} check${failed === 1 ? '' : 's'} failed.`)
  return doctorExitCode(checks)
}
