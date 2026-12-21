import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import { z } from 'zod'
import { fileExists, isMissingFile } from '#tooling/files'
import { runCapture } from '#tooling/run'
import { libraryFolder, vsDevCmdArch, type WindowsArch } from './arch'
import { withoutCertPassword } from './signing'

/** The VS component that provides clang, clang++, lld-link and llvm-rc (`VC\Tools\Llvm\<x64|ARM64>\bin`). */
export const VS_CLANG_COMPONENT = 'Microsoft.VisualStudio.Component.VC.Llvm.Clang'
/** The VS component with the MSVC STL, CRT and x64 libraries clang compiles and links against. */
export const VS_CPP_COMPONENT = 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64'
/** The VS component with the MSVC STL, CRT and ARM64 libraries, and the ARM64 C++ runtime redist. */
export const VS_CPP_ARM64_COMPONENT = 'Microsoft.VisualStudio.Component.VC.Tools.ARM64'

/** The VS component with the MSVC libraries for `arch`. */
export function vsCppComponent(arch: WindowsArch): string {
  return arch === 'arm64' ? VS_CPP_ARM64_COMPONENT : VS_CPP_COMPONENT
}

/** Its name in the Visual Studio Installer. */
export function vsCppComponentName(arch: WindowsArch): string {
  return arch === 'arm64' ? 'MSVC C++ ARM64/ARM64EC build tools' : 'C++ x64/x86 build tools'
}
export const MINIMUM_CLANG_MAJOR = 19
export const MINIMUM_CMAKE = '3.29.0'
export const MINIMUM_WINDOWS_SDK_BUILD = 22621

export interface Version {
  parts: number[]
  raw: string
}

export function parseVersion(raw: string): Version | undefined {
  const match = /^(\d+(?:\.\d+)*)/.exec(raw.trim())
  if (match?.[1] === undefined) return undefined
  return { parts: match[1].split('.').map(Number), raw: match[1] }
}

/** Negative when `a` is older than `b`, zero when equal, positive when newer. Missing parts count as 0. */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a)?.parts ?? []
  const pb = parseVersion(b)?.parts ?? []
  for (let index = 0; index < Math.max(pa.length, pb.length); index++) {
    const difference = (pa[index] ?? 0) - (pb[index] ?? 0)
    if (difference !== 0) return difference
  }
  return 0
}

const vswhereSchema = z.array(
  z.object({
    installationPath: z.string(),
    installationVersion: z.string(),
    displayName: z.string().optional(),
    isComplete: z.boolean().optional(),
    isLaunchable: z.boolean().optional(),
  }).passthrough(),
)

export interface VisualStudioInstance {
  installationPath: string
  installationVersion: string
  displayName: string
}

/** The instances `vswhere -format json` lists, newest first, leaving out incomplete installs. */
export function parseVswhere(output: string): VisualStudioInstance[] {
  if (output.trim() === '') return []
  const parsed = vswhereSchema.parse(JSON.parse(output))
  return parsed
    .filter((instance) => instance.isComplete !== false)
    .map((instance) => ({
      installationPath: instance.installationPath,
      installationVersion: instance.installationVersion,
      displayName: instance.displayName ?? 'Visual Studio',
    }))
    .sort((a, b) => compareVersions(b.installationVersion, a.installationVersion))
}

export function vswherePath(env: Record<string, string | undefined> = process.env): string {
  const programFiles = env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'
  return win32.join(programFiles, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe')
}

/** `vswhere` arguments listing the instances with `components` (every product, including Build Tools). */
export function vswhereArguments(components: readonly string[]): string[] {
  return ['-products', '*', ...components.flatMap((component) => ['-requires', component]), '-format', 'json', '-utf8']
}

export async function findVisualStudio(components: readonly string[] = [VS_CPP_COMPONENT]): Promise<VisualStudioInstance | undefined> {
  const vswhere = vswherePath()
  if ((await fileExists(vswhere)) === false) return undefined
  const result = await runCapture([vswhere, ...vswhereArguments(components)], { cwd: tmpdir() })
  if (result.exitCode !== 0) return undefined
  return parseVswhere(result.stdout)[0]
}

/**
 Visual Studio's LLVM for a PC of `host`: `VC\Tools\Llvm\x64\bin`, or on an ARM64 PC its native `Llvm\ARM64\bin` when
 installed (the x64 one runs there too, emulated). The same clang builds for either architecture.
 */
export async function llvmBinDirectory(instance: VisualStudioInstance, host: WindowsArch = 'x64'): Promise<string> {
  const x64 = win32.join(instance.installationPath, 'VC', 'Tools', 'Llvm', 'x64', 'bin')
  if (host !== 'arm64') return x64
  const arm64 = win32.join(instance.installationPath, 'VC', 'Tools', 'Llvm', 'ARM64', 'bin')
  return (await fileExists(win32.join(arm64, 'clang.exe'))) ? arm64 : x64
}

export interface ClangVersion extends Version {
  major: number
  target?: string
}

/** `clang version 19.1.5` (and the `Target:` line) from `clang --version`. */
export function parseClangVersion(output: string): ClangVersion | undefined {
  const match = /clang version (\d+\.\d+\.\d+)/.exec(output)
  if (match?.[1] === undefined) return undefined
  const version = parseVersion(match[1])
  if (version === undefined) return undefined
  const target = /^Target:\s*(\S+)/m.exec(output)?.[1]
  return { ...version, major: version.parts[0] ?? 0, target: target }
}

/** `cmake version 4.4.4` from `cmake --version`. */
export function parseCMakeVersion(output: string): Version | undefined {
  const match = /cmake version (\d+\.\d+\.\d+)/.exec(output)
  return match?.[1] === undefined ? undefined : parseVersion(match[1])
}

/** `1.13.2` from `ninja --version`. */
export function parseNinjaVersion(output: string): Version | undefined {
  const line = output.trim().split(/\r?\n/)[0] ?? ''
  return /^\d+\.\d+/.test(line) ? parseVersion(line) : undefined
}

/** A value from `reg query <key> /v <name>` output: a string for REG_SZ, a number for REG_DWORD. */
export function parseRegQuery(output: string, name: string): string | number | undefined {
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s+(.+?)\s+(REG_\w+)\s+(.*)$/.exec(line)
    if (match === null || match[1]?.toLowerCase() !== name.toLowerCase()) continue
    const value = match[3]?.trim() ?? ''
    if (match[2] === 'REG_DWORD' || match[2] === 'REG_QWORD') return Number.parseInt(value, 16)
    return value
  }
  return undefined
}

export async function readRegistryValue(key: string, name: string): Promise<string | number | undefined> {
  const result = await runCapture(['reg', 'query', key, '/v', name], { cwd: tmpdir() }).catch(() => undefined)
  if (result === undefined || result.exitCode !== 0) return undefined
  return parseRegQuery(result.stdout, name)
}

/**
 The installed Windows SDK versions (`10.0.x.y`) that have headers, the libraries for `arch`, union metadata and midl
 (its x64 build, which ARM64 Windows runs too), newest first.
 */
export async function installedWindowsSdks(kitsRoot: string, arch: WindowsArch = 'x64'): Promise<string[]> {
  let entries: string[]
  try {
    entries = await readdir(win32.join(kitsRoot, 'Include'))
  } catch (error) {
    if (isMissingFile(error)) return []
    throw error
  }
  const complete: string[] = []
  for (const version of entries.filter((entry) => /^10\.0\.\d+\.\d+$/.test(entry))) {
    const required = [
      win32.join(kitsRoot, 'Include', version, 'um', 'windows.h'),
      win32.join(kitsRoot, 'Lib', version, 'um', libraryFolder(arch), 'kernel32.lib'),
      win32.join(kitsRoot, 'UnionMetadata', version, 'Windows.winmd'),
      win32.join(kitsRoot, 'bin', version, 'x64', 'midl.exe'),
    ]
    if ((await Promise.all(required.map((path) => fileExists(path)))).every(Boolean)) complete.push(version)
  }
  return complete.sort((a, b) => compareVersions(b, a))
}

export const WINDOWS_KITS_KEY = 'HKLM\\SOFTWARE\\Microsoft\\Windows Kits\\Installed Roots'

export async function windowsKitsRoot(): Promise<string> {
  const value = await readRegistryValue(WINDOWS_KITS_KEY, 'KitsRoot10')
  return typeof value === 'string' && value !== '' ? value : 'C:\\Program Files (x86)\\Windows Kits\\10\\'
}

/** `set` output (`NAME=value` lines) as an environment. Lines without `=`, and `=C:`-style drive entries, are skipped. */
export function parseSetOutput(output: string): Record<string, string> {
  const environment: Record<string, string> = {}
  for (const line of output.split(/\r?\n/)) {
    const index = line.indexOf('=')
    if (index <= 0) continue
    environment[line.slice(0, index)] = line.slice(index + 1)
  }
  return environment
}

/** The key Windows uses for PATH in `environment` (`Path`, usually), so updates don't add a second PATH. */
export function pathKey(environment: Record<string, string | undefined>): string {
  return Object.keys(environment).find((key) => key.toUpperCase() === 'PATH') ?? 'Path'
}

/** `environment` with `directories` in front of its PATH. */
export function prependPath(environment: Record<string, string>, directories: readonly string[]): Record<string, string> {
  const key = pathKey(environment)
  const current = environment[key] ?? ''
  return { ...environment, [key]: [...directories, current].filter((part) => part !== '').join(';') }
}

export interface DevEnvironment {
  visualStudio: VisualStudioInstance
  llvmBin: string
  /** The architecture it builds for. */
  arch: WindowsArch
  environment: Record<string, string>
}

/**
 * Variable names that look like secrets (a signing certificate's password, tokens, keys, credentials in URLs). VsDevCmd
 * runs without them, and the cache refuses to hold one. The cache itself only holds what VsDevCmd changed (see
 * `environmentChanges`), so this is a second line, not the first.
 */
export const SECRET_VARIABLE =
  /PASSWORD|PASSWD|PASSPHRASE|SECRET|TOKEN|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY|CREDENTIAL|CONNECTION_?STRING|(^|_)(PASS|PAT|KEY|AUTH)($|_)|_PWD($|_)|(DATABASE|DB|REDIS|MONGO|MONGODB|POSTGRES|MYSQL|AMQP)_URL|(^|_)PROXY$/i

export function isSecretVariable(name: string): boolean {
  return SECRET_VARIABLE.test(name)
}

/** `environment` without its secret-like variables (see `SECRET_VARIABLE`). */
export function withoutSecrets(environment: Record<string, string | undefined>): Record<string, string> {
  const kept: Record<string, string> = {}
  for (const [name, value] of Object.entries(environment)) {
    if (value !== undefined && isSecretVariable(name) === false) kept[name] = value
  }
  return kept
}

/** The variables `after` adds or changes compared with `before`, names compared as Windows does (without case). */
export function environmentChanges(before: Record<string, string | undefined>, after: Record<string, string>): Record<string, string> {
  const previous = new Map(Object.entries(before).map(([name, value]) => [name.toUpperCase(), value]))
  const changes: Record<string, string> = {}
  for (const [name, value] of Object.entries(after)) {
    if (previous.get(name.toUpperCase()) !== value) changes[name] = value
  }
  return changes
}

/** `base` with `changes` applied; a changed variable replaces the base's whatever the case of its name (`Path`, `PATH`). */
export function applyEnvironmentChanges(base: Record<string, string | undefined>, changes: Record<string, string>): Record<string, string> {
  const changed = new Set(Object.keys(changes).map((name) => name.toUpperCase()))
  const environment: Record<string, string> = {}
  for (const [name, value] of Object.entries(base)) {
    if (value !== undefined && changed.has(name.toUpperCase()) === false) environment[name] = value
  }
  return { ...environment, ...changes }
}

/** Bumped when what the cache holds changes, so older caches (format 1 held the whole environment, secrets too) go. */
const DEVENV_CACHE_FORMAT = 4

export function developerEnvironmentKey(
  visualStudio: Pick<VisualStudioInstance, 'installationPath' | 'installationVersion'>,
  path: string,
  arch: WindowsArch = 'x64',
  host: WindowsArch = 'x64',
): string {
  return JSON.stringify({ format: DEVENV_CACHE_FORMAT, path: visualStudio.installationPath, version: visualStudio.installationVersion, PATH: path, arch: arch, host: host })
}

/** The VsDevCmd call that sets up a build for `arch` on a PC of `host` (a cross-compile when they differ). */
export function vsDevCmdArguments(arch: WindowsArch, host: WindowsArch): string {
  return `-arch=${vsDevCmdArch(arch)} -host_arch=${vsDevCmdArch(host)} -no_logo`
}

/** The changes a cache file holds when it is current and holds no secret-like variable; otherwise undefined. */
export function cachedEnvironment(contents: string, key: string): Record<string, string> | undefined {
  try {
    const cached = z.object({ key: z.string(), changes: z.record(z.string(), z.string()) }).parse(JSON.parse(contents))
    if (cached.key !== key) return undefined
    if (Object.keys(cached.changes).some(isSecretVariable)) return undefined
    return cached.changes
  } catch {
    return undefined
  }
}

/**
 * The Visual Studio developer environment for `arch` on a PC of `host` (`VsDevCmd.bat -arch=amd64` for x64, `-arch=arm64`
 * for ARM64, cross-compiling from x64) with VS's LLVM first on PATH: the CLI's own
 * environment with what VsDevCmd changes applied. Only those changes are cached, in `cachePath`, until Visual Studio
 * or PATH changes, so nothing else of the environment (a secret, say) is written to disk. VsDevCmd runs without
 * secret-like variables, and the build gets no signing certificate password. A cache in an older format is deleted.
 */
export async function developerEnvironment(cachePath: string, arch: WindowsArch = 'x64', host: WindowsArch = 'x64'): Promise<DevEnvironment> {
  if (process.platform !== 'win32') {
    throw new Error('nitro-ui-windows native builds need Windows 10 or 11 (x64 or ARM64) with Visual Studio 2022 or 2026 (or their Build Tools). Run `nitro-ui-windows doctor` on the Windows machine.')
  }
  const visualStudio = await findVisualStudio([vsCppComponent(arch), VS_CLANG_COMPONENT])
  if (visualStudio === undefined) {
    throw new Error(
      `Visual Studio 2022 or 2026 (or Build Tools) with "${vsCppComponentName(arch)}" and "C++ Clang Compiler for Windows" was not found` +
      `${arch === 'arm64' ? ' (ARM64 builds need the first: add it in the Visual Studio Installer)' : ''}. Run \`nitro-ui-windows doctor\` for details.`,
    )
  }
  const llvmBin = await llvmBinDirectory(visualStudio, host)
  const developer = (changes: Record<string, string>): DevEnvironment => ({
    visualStudio: visualStudio,
    llvmBin: llvmBin,
    arch: arch,
    environment: prependPath(applyEnvironmentChanges(withoutCertPassword(process.env), changes), [llvmBin]),
  })
  // A tool installed later (CMake, Ninja, Python) changes PATH, which VsDevCmd's PATH is built from.
  const key = developerEnvironmentKey(visualStudio, process.env.PATH ?? '', arch, host)
  const contents = await readFile(cachePath, 'utf8').catch(() => undefined)
  if (contents !== undefined) {
    const cached = cachedEnvironment(contents, key)
    if (cached !== undefined) return developer(cached)
    await rm(cachePath, { force: true })
  }

  const vsDevCmd = win32.join(visualStudio.installationPath, 'Common7', 'Tools', 'VsDevCmd.bat')
  const script = join(tmpdir(), `nitro-ui-windows-devenv-${process.pid}.bat`)
  await writeFile(script, `@echo off\r\ncall "${vsDevCmd}" ${vsDevCmdArguments(arch, host)} >nul\r\nif errorlevel 1 exit /b 1\r\nset\r\n`)
  try {
    const inherited = withoutSecrets(process.env)
    const result = await runCapture(['cmd.exe', '/d', '/c', script], { cwd: tmpdir(), env: inherited })
    if (result.exitCode !== 0) {
      throw new Error(`VsDevCmd.bat failed (exit ${result.exitCode}): ${(result.stderr || result.stdout).trim()}`)
    }
    const changes = withoutSecrets(environmentChanges(inherited, parseSetOutput(result.stdout)))
    if (changes.VSCMD_VER === undefined) throw new Error('VsDevCmd.bat did not set up the developer environment.')
    await mkdir(join(cachePath, '..'), { recursive: true })
    await writeFile(cachePath, JSON.stringify({ key: key, changes: changes }))
    return developer(changes)
  } finally {
    await rm(script, { force: true })
  }
}

/** `Python 3.12.4` from `python --version`. */
export function parsePythonVersion(output: string): Version | undefined {
  const match = /Python (\d+\.\d+\.\d+)/.exec(output)
  return match?.[1] === undefined ? undefined : parseVersion(match[1])
}

/**
 * Whether `path` is the Microsoft Store's `python.exe` alias in `WindowsApps`, which opens the Store instead of running
 * Python when no Store Python is installed. Hermes' configure step would pick it and fail.
 */
export function isStorePythonAlias(path: string): boolean {
  return /[\\/]Microsoft[\\/]WindowsApps[\\/]/i.test(path)
}

/** A real Python 3 on PATH (Hermes' CMake needs one), skipping the Store alias. */
export function findPython(environment: Record<string, string | undefined>): string | undefined {
  const directories = (environment[pathKey(environment)] ?? '').split(';').filter((directory) => directory !== '' && isStorePythonAlias(`${directory}\\`) === false)
  for (const name of ['python', 'python3']) {
    const found = Bun.which(name, { PATH: directories.join(';') })
    if (found !== null) return found
  }
  return undefined
}

/** The full path of `tool` on the environment's PATH, or undefined. */
export function findOnPath(tool: string, environment: Record<string, string | undefined>): string | undefined {
  return Bun.which(tool, { PATH: environment[pathKey(environment)] ?? '' }) ?? undefined
}

/** Parallel compile jobs: one per core, but at most one per 2.5 GB of RAM, since Hermes' VM units need about that much at -O3. */
export function defaultJobs(cpus: number, totalMemoryBytes: number): number {
  const byMemory = Math.floor(totalMemoryBytes / (2.5 * 1024 ** 3))
  return Math.max(1, Math.min(cpus, byMemory))
}
