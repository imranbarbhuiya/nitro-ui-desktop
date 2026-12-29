import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { cpus, totalmem } from 'node:os'
import { join, resolve, sep, win32 } from 'node:path'
import { z } from 'zod'
import { directoryExists, displayPath, fileExists, isMissingFile } from '#tooling/files'
import { packageDirectory } from '#tooling/packageDirectory'
import { CommandFailedError, run, runLines } from '#tooling/run'
import { stripAnsi } from '#tooling/toolOutput'
import type { WidgetDeclaration } from '#tooling/widgetSource'
import { hostArch, outputDirectoryFor, stageSuffix, type WindowsArch } from './arch'
import { toolchainFileName } from './cmake'
import type { ResolvedWindowsConfig } from './config'
import { HERMES_COMPILERS_PACKAGE, HERMES_COMPILERS_VARIABLE } from './hermesCompilers'
import { resolutionRoots } from './packageDirectory'
import { sameWindowsPath } from './paths'
import { prepareWindows, STAGE_DIRECTORY } from './prepare'
import { withoutCertPassword } from './signing'
import { removeStaged } from './staging'
import { defaultJobs, findOnPath, findPython } from './toolchain'
import { bundleWidgetsCommand, widgetBundleName } from './widgets'
import { WINDOWS_APP_SDK_VERSION } from './windowsAppSdk'

export type BuildArch = WindowsArch
export type BuildConfiguration = 'Debug' | 'Release'

export interface BuildOptions {
  root: string
  release: boolean
  /** The PC's own architecture when left out. */
  arch?: BuildArch
  jobs?: number
  clean?: boolean
  /** Release only: where the linker writes the executable's PDB (line tables), kept out of the output directory. */
  symbols?: string
  /** Replaces the app's `.env` files. */
  envFile?: string
  verbose?: boolean
  /** Runs once the JS bundle is built and before the native build, which overwrites the exe and the bundle next to it. */
  beforeNativeBuild?: (executablePath: string) => Promise<void>
}

export interface BuildResult {
  executablePath: string
  desktop: boolean
  widgets: WidgetDeclaration[]
  config: ResolvedWindowsConfig
  configuration: BuildConfiguration
  arch: BuildArch
}

export function parseJobs(value: string | undefined): number | undefined {
  if (value === undefined) return undefined
  const parsed = Number(value)
  if (Number.isInteger(parsed) === false || parsed < 1) {
    throw new Error(`Invalid --jobs value "${value}". Expected a positive integer.`)
  }
  return parsed
}

export function configurationName(release: boolean): BuildConfiguration {
  return release ? 'Release' : 'Debug'
}

/** Where `build` puts the executable: `windows/build/<Debug|Release>/<name>.exe` for x64, `windows/build/arm64/<...>` for ARM64. */
export function executablePath(root: string, config: Pick<ResolvedWindowsConfig, 'name'>, configuration: BuildConfiguration, arch: BuildArch = 'x64'): string {
  return join(outputDirectoryFor(root, configuration, arch), `${config.name}.exe`)
}

/** A configuration's CMake build directory in the stage: `build/<debug|release>` for x64, `build/<debug|release>-arm64`. */
export function buildDirectoryName(configuration: BuildConfiguration, arch: BuildArch = 'x64'): string {
  return `${configuration.toLowerCase()}${stageSuffix(arch)}`
}

/**
 * What `package` takes from the build output (`windows/build/<config>`), and nothing else: a file the app wrote there
 * while running (fonts `Fonts.registerFont` copied, logs) or a leftover from older builds never ships. The build
 * record hashes the same files.
 */
export function buildOutputAllowlist(config: Pick<ResolvedWindowsConfig, 'name'>): { required: string[]; optional: string[]; directories: string[] } {
  return {
    required: [`${config.name}.exe`, 'main.hbc'],
    optional: ['Microsoft.WindowsAppRuntime.Bootstrap.dll', widgetBundleName(true)],
    directories: ['assets'],
  }
}

/**
 * What a build's output was made from: the CLI and Windows App SDK versions, the resolved config, and the SHA-256 of
 * each file `package` takes from it (by path relative to the output folder, with `/`). `build` deletes the record when
 * it starts and writes it when it succeeds; `package --skip-build` refuses output whose record is missing or differs.
 */
export interface OutputStamp {
  cli: string
  /** Package the features actually linked into this executable, even if dependencies have since changed. */
  desktop: boolean
  /** The widgets in the output's widget bundle, for the package's manifest. */
  widgets: WidgetDeclaration[]
  windowsAppSdk: string
  config: string
  files: Record<string, string>
}

/** Where `build` records the output stamp of a configuration (in the stage, so nothing extra lands next to the exe). */
export function outputStampPath(root: string, configuration: BuildConfiguration, arch: BuildArch = 'x64'): string {
  return join(root, STAGE_DIRECTORY, 'build', buildDirectoryName(configuration, arch), 'nitro-output.json')
}

function sortedJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(sortedJson).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, item]) => item !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${sortedJson(item)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

export function outputStamp(options: { cliVersion: string; config: ResolvedWindowsConfig; files: Record<string, string>; desktop?: boolean; widgets?: WidgetDeclaration[] }): OutputStamp {
  return {
    cli: options.cliVersion,
    desktop: options.desktop === true,
    widgets: options.widgets ?? [],
    windowsAppSdk: WINDOWS_APP_SDK_VERSION,
    config: createHash('sha256').update(sortedJson(options.config)).digest('hex'),
    files: options.files,
  }
}

/** Every file under `directory`, as paths relative to it. */
export async function listFiles(directory: string): Promise<string[]> {
  const files: string[] = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) files.push(...(await listFiles(join(directory, entry.name))).map((file) => join(entry.name, file)))
    else files.push(entry.name)
  }
  return files
}

/** The SHA-256 of each allowlisted file in a build's output folder that exists, by relative path with `/`. */
export async function outputHashes(outputDirectory: string, config: Pick<ResolvedWindowsConfig, 'name'>): Promise<Record<string, string>> {
  const allowlist = buildOutputAllowlist(config)
  const files: string[] = []
  for (const file of [...allowlist.required, ...allowlist.optional]) if (await fileExists(join(outputDirectory, file))) files.push(file)
  for (const directory of allowlist.directories) {
    if ((await directoryExists(join(outputDirectory, directory))) === false) continue
    for (const file of await listFiles(join(outputDirectory, directory))) files.push(`${directory}/${file.split(sep).join('/')}`)
  }
  const hashes: Record<string, string> = {}
  for (const file of files.sort()) hashes[file] = await sha256File(join(outputDirectory, ...file.split('/')))
  return hashes
}

function listed(files: readonly string[]): string {
  return files.length > 3 ? `${files.slice(0, 3).join(', ')} and ${files.length - 3} more` : files.join(', ')
}

/** Why a build's output may not be packaged as it is, or undefined when its stamp matches. */
export function outputStampProblem(recorded: unknown, current: OutputStamp, executable: string): string | undefined {
  const stamp = recorded as Partial<OutputStamp> | undefined
  const problems: string[] = []
  if (stamp === undefined || typeof stamp !== 'object' || stamp === null) {
    problems.push('it has no build record: the last build failed or was stopped, or it was built by an older nitro-ui-windows, or not by `nitro-ui-windows build`')
  } else {
    if (stamp.cli !== current.cli) problems.push(`it was built by nitro-ui-windows ${stamp.cli ?? '(unknown)'}, and this is ${current.cli}`)
    if (stamp.windowsAppSdk !== current.windowsAppSdk) problems.push(`it was built against Windows App SDK ${stamp.windowsAppSdk ?? '(unknown)'}, and this packages ${current.windowsAppSdk}`)
    if (stamp.config !== current.config) problems.push('windows/config.json or app.json changed since it was built')
    const before = stamp.files !== null && typeof stamp.files === 'object' ? stamp.files : {}
    const changed = Object.keys(current.files).filter((file) => file in before && before[file] !== current.files[file])
    const added = Object.keys(current.files).filter((file) => (file in before) === false)
    const removed = Object.keys(before).filter((file) => (file in current.files) === false)
    if (changed.length > 0) problems.push(`${listed(changed)} changed since nitro-ui-windows built ${changed.length === 1 ? 'it' : 'them'}`)
    if (added.length > 0) problems.push(`${listed(added)} ${added.length === 1 ? 'is' : 'are'} new since the build`)
    if (removed.length > 0) problems.push(`${listed(removed)} ${removed.length === 1 ? 'is' : 'are'} gone since the build`)
  }
  return problems.length === 0 ? undefined : `Cannot package ${executable} with --skip-build: ${problems.join('; ')}. Run \`nitro-ui-windows package\` without --skip-build.`
}

export async function sha256File(path: string): Promise<string> {
  return createHash('sha256').update(await readFile(path)).digest('hex')
}

export async function cliVersion(): Promise<string> {
  const { version } = await import('../package.json')
  return version
}

/** The `cmake` configure command for one configuration's build directory. */
export function configureCommand(options: {
  cmake: string
  stageRoot: string
  buildDirectory: string
  configuration: BuildConfiguration
  ninja: string
  python: string
  outputDirectory: string
  bundleFile: string
  frameworkSource?: string
  symbolsDirectory?: string
  arch?: BuildArch
}): string[] {
  return [
    options.cmake,
    '-S',
    options.stageRoot,
    '-B',
    options.buildDirectory,
    '-G',
    'Ninja',
    `-DCMAKE_BUILD_TYPE=${options.configuration}`,
    `-DCMAKE_TOOLCHAIN_FILE=${join(options.stageRoot, toolchainFileName(options.arch ?? 'x64'))}`,
    `-DCMAKE_MAKE_PROGRAM=${options.ninja}`,
    `-DPython_EXECUTABLE=${options.python}`,
    `-DNITRO_APP_OUTPUT_DIRECTORY=${options.outputDirectory}`,
    `-DNITRO_BUNDLE_FILE=${options.bundleFile}`,
    `-DNITRO_FRAMEWORK_SOURCE=${options.frameworkSource ?? ''}`,
    `-DNITRO_SYMBOLS_DIRECTORY=${options.symbolsDirectory ?? ''}`,
  ]
}

/** clang's `2 errors generated.` and Ninja's `build stopped` lines, which repeat what the errors already say. */
const SUMMARY = /^\d+ (?:warnings? and \d+ )?errors? generated\.$|^ninja: build stopped/

/** The compiler and linker errors in a Ninja log, each with the lines after it, for a short failure message. */
export function buildErrors(output: string, limit = 40): string[] {
  const lines = stripAnsi(output).split(/\r?\n/)
  const errors: string[] = []
  for (let index = 0; index < lines.length && errors.length < limit; index++) {
    const line = lines[index] ?? ''
    if (SUMMARY.test(line) || /\berror\b[: ]|^FAILED: |CMake Error/i.test(line) === false) continue
    if (line.startsWith('FAILED: ')) {
      errors.push(line)
      continue
    }
    const context = [line]
    for (let next = index + 1; next < lines.length && next <= index + 3; next++) {
      const following = lines[next] ?? ''
      if (SUMMARY.test(following) || /^\[\d+\/\d+\]|^FAILED: |\berror\b[: ]/i.test(following) || following.trim() === '') break
      context.push(following)
    }
    errors.push(context.join('\n'))
  }
  return errors
}

/** Runs a tool with one redrawn progress line (from Ninja's `[n/m]`), saving the full output to `logPath`. */
async function runWithProgress(command: string[], options: { cwd: string; env: Record<string, string>; label: string; logPath: string; verbose?: boolean }): Promise<void> {
  if (options.verbose === true) {
    await run(command, { cwd: options.cwd, env: options.env, verbose: true })
    return
  }
  const interactive = process.stdout.isTTY === true
  if (interactive) process.stdout.write(`${options.label}...`)
  else console.log(`${options.label}...`)
  const { status, output } = await runLines(command, {
    cwd: options.cwd,
    env: options.env,
    onLine: (line) => {
      const step = interactive ? /^\[(\d+)\/(\d+)\]/.exec(stripAnsi(line)) : null
      if (step !== null) process.stdout.write(`\r\u001B[2K${options.label}... ${step[1]}/${step[2]}`)
    },
  })
  if (interactive) process.stdout.write('\r\u001B[2K')
  await mkdir(join(options.logPath, '..'), { recursive: true })
  await writeFile(options.logPath, `${stripAnsi(output)}\n`)
  if (status !== 0) {
    const errors = buildErrors(output)
    console.error(errors.length === 0 ? stripAnsi(output).trimEnd().split('\n').slice(-40).join('\n') : errors.join('\n\n'))
    console.error(`\nFull output: ${displayPath(options.logPath)}`)
    throw new CommandFailedError(command, status)
  }
}

/** Replaces the asset catalog next to the executable (images and fonts, which ImageLoader reads at run time). */
async function copyAssets(from: string, to: string): Promise<void> {
  await rm(to, { recursive: true, force: true })
  if (await directoryExists(from)) await cp(from, to, { recursive: true })
}

/**
 Why `symbols` cannot take a build's PDB, or undefined: it is for Release builds only (`release` must be true, not just
 left out), and not in the output directory, or under it, whose files ship with the app.
 */
export function symbolsProblem(symbols: string, release: boolean | undefined, outputDirectory: string): string | undefined {
  if (release !== true) return '--symbols is for --release builds: a Debug build has its PDB next to the exe.'
  // Windows paths, compared without case as the file system does.
  const fromOutput = win32.relative(win32.resolve(outputDirectory).toLowerCase(), win32.resolve(symbols).toLowerCase())
  // Outside only through `..` as a whole segment: `..pdb` is a directory inside it.
  const outside = fromOutput === '..' || fromOutput.startsWith('..\\') || win32.isAbsolute(fromOutput)
  if (!outside) {
    return `--symbols ${symbols} is in the build's output directory ${outputDirectory}, whose files ship with the app: name a directory outside it.`
  }
  return undefined
}

/** What a build directory was configured with and compiled from, kept in it as nitro-configure.json. */
export function buildStamp(configure: readonly string[], packages: Readonly<Record<string, string>>): string {
  return JSON.stringify({ configure: configure, packages: packages })
}

const recordedStamp = z.object({ packages: z.record(z.string(), z.string()) })

/**
 Why a build directory's objects cannot be kept, given its stamp (`previous`, undefined when it has none) and the
 staged packages now; undefined when they can. Ninja rebuilds what is older than its sources, and the files of a
 package installed since (another NitroUI version) can be older than the objects built from the one before: they would
 be linked as they are. A stamp from before the packages were recorded counts as changed, and so does no stamp in a
 directory that has files (`hasFiles`): a removal that failed partway can delete the stamp and leave objects behind.
 Package directories are compared case-insensitively on Windows (`platform`), where the same one can come back as
 `C:\` or `c:\`.
 */
export function stalePackages(
  previous: string | undefined,
  packages: Readonly<Record<string, string>>,
  { hasFiles = false, platform = process.platform }: { hasFiles?: boolean; platform?: NodeJS.Platform } = {},
): string | undefined {
  if (previous === undefined) return hasFiles ? 'it has build files but no record of the packages they were built from' : undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(previous)
  } catch {
    return 'its record of the packages it was built from is unreadable'
  }
  const recorded = recordedStamp.safeParse(parsed)
  if (!recorded.success) return 'it has no record of the packages it was built from'
  const names = [...new Set([...Object.keys(recorded.data.packages), ...Object.keys(packages)])].sort()
  const changed = names.filter((name) => !samePackageEntry(recorded.data.packages[name], packages[name], platform))
  if (changed.length === 0) return undefined
  return `${changed.map((name) => `${name} ${versionOf(recorded.data.packages[name])} -> ${versionOf(packages[name])}`).join(', ')} since it was built`
}

/** Whether two `<version> <directory>` entries name the same version in the same directory. */
function samePackageEntry(a: string | undefined, b: string | undefined, platform: NodeJS.Platform): boolean {
  if (a === undefined || b === undefined) return a === b
  if (platform !== 'win32') return a === b
  const [versionA, directoryA] = splitEntry(a)
  const [versionB, directoryB] = splitEntry(b)
  if (versionA !== versionB) return false
  if (directoryA === '' || directoryB === '') return directoryA === directoryB
  return sameWindowsPath(directoryA, directoryB)
}

function splitEntry(entry: string): [string, string] {
  const space = entry.indexOf(' ')
  return space === -1 ? [entry, ''] : [entry.slice(0, space), entry.slice(space + 1)]
}

async function hasEntries(directory: string): Promise<boolean> {
  try {
    return (await readdir(directory)).length > 0
  } catch (error) {
    if (isMissingFile(error)) return false
    throw error
  }
}

function versionOf(entry: string | undefined): string {
  return entry === undefined ? '(none)' : (entry.split(' ')[0] ?? entry)
}

export async function buildWindows(options: BuildOptions): Promise<BuildResult> {
  const { root, verbose } = options
  const configuration = configurationName(options.release)
  const lower = configuration.toLowerCase()
  const started = performance.now()
  const arch = options.arch ?? (await hostArch())
  const outputDirectory = outputDirectoryFor(root, configuration, arch)
  if (options.symbols !== undefined) {
    const problem = symbolsProblem(options.symbols, options.release, outputDirectory)
    if (problem !== undefined) throw new Error(problem)
  }

  // The record of the last good build goes first: a build that fails half-way (new JS and assets, the old exe) must not
  // be packaged with --skip-build as if it were that build.
  await rm(outputStampPath(root, configuration, arch), { force: true })

  const prepared = await prepareWindows(root, { clean: options.clean, verbose: verbose, arch: arch })
  if (prepared.toolchain === undefined) {
    throw new Error('nitro-ui-windows build needs Windows 10 or 11 (x64 or ARM64). Run `nitro-ui-windows doctor` there.')
  }
  const { config, stageRoot } = prepared
  const environment = prepared.toolchain.dev.environment
  const cmake = findOnPath('cmake', environment)
  const ninja = findOnPath('ninja', environment)
  const python = findPython(environment)
  if (cmake === undefined || ninja === undefined || python === undefined) {
    throw new Error(`Cannot find ${[cmake === undefined ? 'CMake' : '', ninja === undefined ? 'Ninja' : '', python === undefined ? 'Python 3' : ''].filter(Boolean).join(', ')}. Run \`nitro-ui-windows doctor\`.`)
  }

  // JS: Debug bundles main.js; Release compiles main.hbc and the Static Hermes framework unit that goes into the exe.
  const bundleDirectory = join(stageRoot, 'bundle', lower)
  await mkdir(bundleDirectory, { recursive: true })
  const bundlerDirectory = packageDirectory('nitro-ui-bundler', resolutionRoots(root))
  const bundleFile = join(bundleDirectory, options.release ? 'main.hbc' : 'main.js')
  const frameworkSource = options.release ? join(bundleDirectory, 'NitroUIFramework.c') : undefined
  // The long spelling of the app folder: a module reached through a link resolves to it, and the bundler tells modules
  // apart by path, so an 8.3 short spelling (a project under a temp folder, say) would bundle such a module twice.
  const appRoot = realpathSync.native(resolve(root))
  const workerArgs = [
    process.execPath,
    '--preload',
    resolve(import.meta.dir, 'preload.ts'),
    resolve(import.meta.dir, 'bundleWorker.ts'),
    '--bundler',
    bundlerDirectory,
    '--mode',
    lower,
    '--entry',
    resolve(appRoot, config.entry),
    '--output',
    bundleFile,
    '--asset-catalog',
    join(bundleDirectory, 'assets'),
    '--react-compiler',
    String(config.reactCompiler),
    '--root',
    appRoot,
    '--plugins',
    JSON.stringify(config.bundlerPlugins),
  ]
  if (options.envFile !== undefined) workerArgs.push('--env-file', options.envFile)
  if (frameworkSource !== undefined) {
    workerArgs.push('--framework-source', frameworkSource, '--sourcemap-output', join(bundleDirectory, 'main.hbc.map'))
  }
  const bundlerEnvironment = {
    ...withoutCertPassword(process.env),
    NITRO_UI_WINDOWS_BUNDLER_DIRECTORY: bundlerDirectory,
    // A Release bundle compiles with the hermesc and shermes CMake uses, on an ARM64 PC too (preload.ts).
    [HERMES_COMPILERS_VARIABLE]: join(stageRoot, 'packages', HERMES_COMPILERS_PACKAGE, 'bin'),
  }
  const bundleStarted = performance.now()
  await run(workerArgs, { cwd: root, verbose: verbose, env: bundlerEnvironment })
  console.log(`Bundled JS (${lower}) in ${((performance.now() - bundleStarted) / 1000).toFixed(1)}s`)
  await copyAssets(join(bundleDirectory, 'assets'), join(outputDirectory, 'assets'))
  const widgetBundle = join(outputDirectory, widgetBundleName(options.release))
  if (prepared.widgets.length === 0) {
    await rm(widgetBundle, { force: true })
  } else {
    await mkdir(outputDirectory, { recursive: true })
    await run(
      bundleWidgetsCommand({ root: root, stageRoot: stageRoot, config: config, release: options.release, output: widgetBundle, envFile: options.envFile }),
      { cwd: root, verbose: verbose, env: bundlerEnvironment },
    )
  }

  await options.beforeNativeBuild?.(executablePath(root, config, configuration, arch))

  // Native: configure once per build directory (Ninja reconfigures by itself when the CMakeLists changes), then build.
  const buildName = buildDirectoryName(configuration, arch)
  const buildDirectory = join(stageRoot, 'build', buildName)
  const configure = configureCommand({
    cmake: cmake,
    stageRoot: stageRoot,
    buildDirectory: buildDirectory,
    configuration: configuration,
    ninja: ninja,
    python: python,
    outputDirectory: outputDirectory,
    bundleFile: bundleFile,
    frameworkSource: frameworkSource,
    symbolsDirectory: options.symbols,
    arch: arch,
  })
  if (options.symbols !== undefined) await mkdir(options.symbols, { recursive: true })
  const stampPath = join(buildDirectory, 'nitro-configure.json')
  const stamp = buildStamp(configure, prepared.packages)
  let previous = await readFile(stampPath, 'utf8').catch((error: unknown) => {
    if (isMissingFile(error)) return undefined
    throw error
  })
  const stale = stalePackages(previous, prepared.packages, { hasFiles: await hasEntries(buildDirectory) })
  if (stale !== undefined) {
    console.log(`Building ${buildName} from scratch: ${stale}.`)
    await removeStaged(buildDirectory, prepared.stageRoot)
    previous = undefined
  }
  const logs = join(root, STAGE_DIRECTORY, 'logs')
  if (previous !== stamp || (await fileExists(join(buildDirectory, 'CMakeCache.txt'))) === false) {
    const configureStarted = performance.now()
    await runWithProgress(configure, { cwd: root, env: environment, label: `Configuring CMake (${lower}, ${arch})`, logPath: join(logs, `configure-${buildName}.log`), verbose: verbose })
    await writeFile(stampPath, stamp)
    console.log(`Configured CMake (${lower}, ${arch}) in ${((performance.now() - configureStarted) / 1000).toFixed(1)}s`)
  }
  const jobs = options.jobs ?? defaultJobs(cpus().length, totalmem())
  const nativeStarted = performance.now()
  try {
    await runWithProgress([cmake, '--build', buildDirectory, '-j', String(jobs)], {
      cwd: root,
      env: environment,
      label: `Compiling native code (${lower}, ${arch}, ${jobs} jobs)`,
      logPath: join(logs, `build-${buildName}.log`),
      verbose: verbose,
    })
  } catch (error) {
    if ((error instanceof CommandFailedError) === false) throw error
    const appModules = prepared.modules.filter((module) => module.framework === false).map((module) => module.packageName)
    const hint = appModules.length === 0 ? '' : ` If the errors are in a native module, add its package to nativeModules.exclude in windows/config.json (linked: ${appModules.join(', ')}).`
    throw new Error(`Windows native build failed. See the errors above.${hint}`, { cause: error })
  }
  console.log(`Compiled native code (${lower}, ${arch}) in ${((performance.now() - nativeStarted) / 1000).toFixed(1)}s`)

  const executable = executablePath(root, config, configuration, arch)
  if ((await fileExists(executable)) === false) throw new Error(`Expected the built executable at ${displayPath(executable)}, but it is missing.`)
  const desktop = prepared.modules.some((module) => module.packageName === 'nitro-ui-desktop')
  const record = outputStamp({ cliVersion: await cliVersion(), config: config, files: await outputHashes(outputDirectory, config), desktop: desktop, widgets: prepared.widgets })
  await writeFile(outputStampPath(root, configuration, arch), `${JSON.stringify(record, null, 2)}\n`)
  console.log(`Built ${displayPath(executable)} (${configuration}, ${arch}) in ${((performance.now() - started) / 1000).toFixed(1)}s`)
  return { executablePath: executable, desktop: desktop, widgets: prepared.widgets, config: config, configuration: configuration, arch: arch }
}
