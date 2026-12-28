import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { directoryExists, displayPath, fileExists, isMissingFile, writeChanged } from '#tooling/files'
import type { WidgetDeclaration } from '#tooling/widgetSource'
import { readPackageManifest, tryPackageDirectory } from '#tooling/packageDirectory'
import { SUPPORTED_NITRO_CORE_VERSION } from '#tooling/versions'
import { hostArch, manifestArch, stageSuffix, type WindowsArch } from './arch'
import { readAppIcon } from './appIcon'
import { comClassId } from './comClassId'
import { appManifestFileName, cmakeLists, modulesSource, resourceScript, toolchainFile, toolchainFileName } from './cmake'
import { readWindowsConfig, type ResolvedWindowsConfig } from './config'
import { handWrittenClasses } from './implementations'
import { APP_MANIFEST_PATH, appManifest } from './init'
import { discoverModules, type WindowsModule } from './modules'
import { runNitrogenPass, type PassResult } from './nitrogenPass'
import { packageRoot, resolutionRoots } from './packageDirectory'
import { assertNotInNodeModules, linkDirectory, pruneEntries, removeStaged } from './staging'
import { missingHermesCompilersMessage } from './hermesCompilers'
import { generateStubs, type GeneratedLibrary, type StubReport } from './stubs'
import { developerEnvironment, installedWindowsSdks, windowsKitsRoot, type DevEnvironment } from './toolchain'
import { verifyInstalledVersions } from './versions'
import { prepareWidgets } from './widgets'
import {
  cppwinrtExecutable,
  generateProjection,
  restorePackages,
  WIDGETS_PACKAGE,
  WINDOWS_APP_SDK_PACKAGES,
  WINDOWS_APP_SDK_VERSION,
  windowsAppSdkWinmds,
} from './windowsAppSdk'

export const STAGE_DIRECTORY = '.nitro/windows'

/** Where the developer environment for `arch` is cached: `devenv.json` (x64), `devenv-arm64.json`. */
export function devEnvironmentCachePath(stageRoot: string, arch: WindowsArch): string {
  return join(stageRoot, `devenv${stageSuffix(arch)}.json`)
}

/** C++ sources of the app itself, compiled into its executable (with the host's AppHost API). */
export const APP_NATIVE_DIRECTORY = 'windows/native'

export interface PrepareResult {
  config: ResolvedWindowsConfig
  stageRoot: string
  modules: WindowsModule[]
  /** The app's widgets for the Widgets Board. */
  widgets: WidgetDeclaration[]
  stubs: StubReport[]
  /** Only on Windows: the developer environment and Windows SDK the build uses, for `arch`. */
  toolchain?: { dev: DevEnvironment; sdkVersion: string; arch: WindowsArch }
  /** Each staged package (STAGED_PACKAGES) as `<version> <directory>`: what the native build compiles from. */
  packages: Record<string, string>
}

/** The installed packages staged as junctions in `.nitro/windows/packages/`, which the generated CMakeLists builds from. */
export const STAGED_PACKAGES = [
  'nitro-core',
  'nitro-hermes',
  'nitro-hermes-windows64',
  'nitro-ui-layout',
  'layout-provider',
  'nitro-ui-core',
  'nitro-ui-runtime',
  'nitro-ui-windows',
] as const

async function readTextFiles(directory: string, pattern: RegExp): Promise<Map<string, string>> {
  const files = new Map<string, string>()
  let entries: string[]
  try {
    entries = await readdir(directory)
  } catch (error) {
    if (isMissingFile(error)) return files
    throw error
  }
  for (const name of entries.filter((entry) => pattern.test(entry)).sort()) {
    files.set(name, await readFile(join(directory, name), 'utf8'))
  }
  return files
}

/** The version in `directory`'s package.json, or `unknown`. */
async function packageVersion(directory: string): Promise<string> {
  const manifest = z.object({ version: z.string() }).safeParse(await readPackageManifest(join(directory, 'package.json')).catch(() => undefined))
  return manifest.success ? manifest.data.version : 'unknown'
}

/** nitrogen from this package's own dependencies, at the pinned version. */
async function pinnedNitrogen(searchRoots: string[]): Promise<{ entry: string; version: string }> {
  const directory = tryPackageDirectory('nitrogen', [packageRoot(), ...searchRoots])
  if (directory === undefined) throw new Error('Cannot find nitrogen. Run `bun install`.')
  const manifest = z.object({ version: z.string() }).parse(await readPackageManifest(join(directory, 'package.json')))
  if (manifest.version !== SUPPORTED_NITRO_CORE_VERSION) {
    throw new Error(`nitrogen ${manifest.version} is installed, but nitro-ui-windows needs ${SUPPORTED_NITRO_CORE_VERSION}.`)
  }
  return { entry: join(directory, 'lib', 'index.js'), version: manifest.version }
}

/** Writes the stubs for every generated library, replacing the previous ones. */
async function writeStubs(passes: readonly PassResult[], stageRoot: string): Promise<StubReport[]> {
  const libraries: GeneratedLibrary[] = []
  for (const pass of passes) {
    libraries.push({
      lib: pass.module.lib,
      namespace: pass.module.namespace,
      specHeaders: await readTextFiles(join(pass.generatedDirectory, 'shared', 'c++', 'include', pass.module.lib), /^Hybrid\w+Spec\.hpp$/),
      bindings: await readTextFiles(join(pass.generatedDirectory, 'android', 'c++'), /^Hybrid\w+SpecClass\.cpp$/),
      handWritten: handWrittenClasses(pass.module.lib),
    })
  }
  const { files, reports } = generateStubs(libraries)
  for (const pass of passes) {
    const stubsDirectory = join(pass.generatedDirectory, 'stubs')
    const expected = new Set<string>()
    for (const file of files.get(pass.module.lib) ?? []) {
      expected.add(file.path.split('/').pop() ?? file.path)
      await writeChanged(join(stubsDirectory, 'include', file.path), file.contents)
    }
    await pruneEntries(join(stubsDirectory, 'include', pass.module.lib), expected, stageRoot)
  }
  return reports
}

/** Restores the pinned Windows App SDK packages and projects them (with the Windows SDK) into C++/WinRT headers. */
async function prepareWindowsAppSdk(options: {
  root: string
  stageRoot: string
  sdkVersion: string
  widgets: boolean
  verbose?: boolean
}): Promise<void> {
  const packages = await restorePackages(options.widgets ? [...WINDOWS_APP_SDK_PACKAGES, WIDGETS_PACKAGE] : WINDOWS_APP_SDK_PACKAGES, { log: (message) => console.log(message) })
  const nugetDirectory = join(options.stageRoot, 'nuget')
  for (const [id, directory] of packages) {
    await linkDirectory(join(nugetDirectory, id), directory, options.stageRoot)
  }
  await pruneEntries(nugetDirectory, new Set(packages.keys()), options.stageRoot)
  const started = performance.now()
  const projection = await generateProjection({
    cppwinrt: cppwinrtExecutable(packages),
    sdkVersion: options.sdkVersion,
    winmds: await windowsAppSdkWinmds(packages),
    outputDirectory: join(options.stageRoot, 'generated', 'cppwinrt'),
    cwd: options.root,
    verbose: options.verbose,
  })
  if (projection === 'generated') {
    console.log(`Generated the C++/WinRT projection (Windows SDK ${options.sdkVersion}) in ${((performance.now() - started) / 1000).toFixed(1)}s`)
  }
}

export function prepareSummary(config: Pick<ResolvedWindowsConfig, 'displayName'>, modules: readonly WindowsModule[], stubs: readonly StubReport[]): string {
  const throwing = stubs.reduce((total, report) => total + report.throwing.length, 0)
  const implemented = stubs.reduce((total, report) => total + report.implemented.length, 0)
  const appModules = modules.filter((module) => module.framework === false).map((module) => module.packageName)
  return (
    `Prepared ${config.displayName} for Windows: ${modules.length} native modules` +
    `${appModules.length > 0 ? ` (app: ${appModules.join(', ')})` : ''}, ` +
    `${implemented} classes implemented on Windows${throwing > 0 ? `, ${throwing} without Windows code, which throw when called` : ''}.`
  )
}

/**
 * An app manifest for `arch`: its own `<assemblyIdentity>` (the first, before any `<dependency>`) says that
 * architecture, which Windows checks against the executable's; the identities of its dependencies (the common
 * controls, `*`) are left as they are. A manifest whose identity names no architecture is returned unchanged.
 */
export function manifestForArch(manifest: string, arch: WindowsArch): string {
  const identity = /<assemblyIdentity\b[^>]*>/.exec(manifest)
  if (identity === null) return manifest
  const dependency = manifest.search(/<dependency\b/)
  if (dependency !== -1 && dependency < identity.index) return manifest
  const rewritten = identity[0].replace(/(\sprocessorArchitecture\s*=\s*)(["'])[^"']*\2/, `$1$2${manifestArch(arch)}$2`)
  return manifest.slice(0, identity.index) + rewritten + manifest.slice(identity.index + identity[0].length)
}

/** TaskDialogIndirect requires Common Controls v6, including for apps initialized before desktop support. */
export function withCommonControls(manifest: string): string {
  const xml = manifest.replace(/<!--[\s\S]*?-->/g, (comment) => ' '.repeat(comment.length))
  for (const [identity] of xml.matchAll(/<assemblyIdentity\b[^>]*>/g)) {
    if (!/\sname\s*=\s*["']Microsoft\.Windows\.Common-Controls["']/i.test(identity)) continue
    if (/\sversion\s*=\s*["']6\.0\.0\.0["']/.test(identity)) return manifest
    throw new Error('Desktop dialogs require Microsoft.Windows.Common-Controls version 6.0.0.0 in windows/app.manifest.')
  }
  const end = xml.lastIndexOf('</assembly>')
  if (end === -1) throw new Error('The executable manifest has no </assembly> element.')
  return `${manifest.slice(0, end)}  <dependency>
    <dependentAssembly>
      <assemblyIdentity type="win32" name="Microsoft.Windows.Common-Controls" version="6.0.0.0" processorArchitecture="*" publicKeyToken="6595b64144ccf1df" language="*"/>
    </dependentAssembly>
  </dependency>
${manifest.slice(end)}`
}

/**
 * Stages everything the Windows build needs in `.nitro/windows/`: junctions to the installed packages, the Windows
 * nitrogen pass and stubs for every module, the module registration and resource sources, the CMake project and (on
 * Windows) the clang toolchain file for `arch` (the PC's own architecture by default), the pinned Windows App SDK and
 * its C++/WinRT projection. Never writes to node_modules.
 */
export async function prepareWindows(
  root: string,
  options: { clean?: boolean; quiet?: boolean; verbose?: boolean; skipToolchain?: boolean; arch?: WindowsArch } = {},
): Promise<PrepareResult> {
  const config = await readWindowsConfig(root)
  const searchRoots = resolutionRoots(root)
  const resolved = await verifyInstalledVersions({ root: root, searchRoots: searchRoots, layoutEngine: config.layoutEngine })
  const directoryOf = (name: string): string => {
    const entry = resolved.get(name)
    if (entry === undefined) throw new Error(`Internal error: package "${name}" was not resolved.`)
    return entry.directory
  }

  const stageRoot = join(root, STAGE_DIRECTORY)
  await mkdir(stageRoot, { recursive: true })
  await assertNotInNodeModules(stageRoot, root)
  if (options.clean === true) {
    for (const entry of ['codegen', 'generated', 'build']) await removeStaged(join(stageRoot, entry), stageRoot)
  }

  // Installed packages, as junctions.
  const packagesDirectory = join(stageRoot, 'packages')
  const hermesCompilers = tryPackageDirectory('nitro-hermes-windows64', [directoryOf('nitro-hermes'), root])
  const staged: Record<string, string | undefined> = {
    'nitro-core': directoryOf('nitro-core'),
    'nitro-hermes': directoryOf('nitro-hermes'),
    'nitro-hermes-windows64': hermesCompilers,
    'nitro-ui-layout': directoryOf('nitro-ui-layout'),
    'layout-provider': directoryOf(config.layoutEngine),
    'nitro-ui-core': directoryOf('nitro-ui-core'),
    'nitro-ui-runtime': directoryOf('nitro-ui-runtime'),
    'nitro-ui-windows': packageRoot(),
  }
  const packages: Record<string, string> = {}
  for (const [name, target] of Object.entries(staged)) {
    if (target === undefined) {
      if (process.platform === 'win32') {
        throw new Error(missingHermesCompilersMessage(await hostArch()))
      }
      continue
    }
    await linkDirectory(join(packagesDirectory, name), target, stageRoot)
    packages[name] = `${await packageVersion(target)} ${target}`
  }
  await pruneEntries(packagesDirectory, new Set(Object.keys(staged)), stageRoot)

  // The Windows nitrogen pass and stubs.
  const discovery = await discoverModules({
    root: root,
    searchRoots: searchRoots,
    modulePatterns: config.modules,
    include: config.nativeModules.include,
    exclude: config.nativeModules.exclude,
  })
  for (const skipped of discovery.skipped) {
    console.warn(`[nitro-ui-windows] Skipping native module "${skipped.packageName}": ${skipped.reason}.`)
  }
  const widgets = await prepareWidgets({ root: root, stageRoot: stageRoot, config: config, modules: discovery.modules })
  const nitrogen = await pinnedNitrogen(searchRoots)
  const passes: PassResult[] = []
  for (const module of discovery.modules) {
    const started = performance.now()
    const pass = await runNitrogenPass({
      module: module,
      appRoot: root,
      stageRoot: stageRoot,
      nitrogenEntry: nitrogen.entry,
      nitrogenVersion: nitrogen.version,
      rewritten: passes,
      clean: options.clean,
      verbose: options.verbose,
    })
    if (pass.reused === false && options.quiet !== true) {
      console.log(`Windows nitrogen pass: ${module.packageName} (${pass.classes.length} ${pass.classes.length === 1 ? 'spec' : 'specs'}) in ${((performance.now() - started) / 1000).toFixed(1)}s`)
    }
    passes.push(pass)
  }
  await pruneEntries(join(stageRoot, 'codegen'), new Set(discovery.modules.map((module) => module.lib)), stageRoot)
  const stubs = await writeStubs(passes, stageRoot)

  // Sources and the CMake project.
  const generated = join(stageRoot, 'generated')
  const cmakeModules = discovery.modules.map((module) => ({ lib: module.lib, namespace: module.namespace, debugOnly: module.debugOnly }))
  await writeChanged(
    join(generated, 'NitroWindowsModules.cpp'),
    modulesSource(cmakeModules, { appId: config.appId, displayName: config.displayName, windowsAppSdk: WINDOWS_APP_SDK_VERSION, widgets: { scheme: config.scheme, classId: comClassId('NitroUI.Widgets', config.appId, config.publisher), declarations: widgets } }),
  )
  // The app's own native sources (windows/native/**/*.cpp), compiled into the executable.
  const appNative = join(root, APP_NATIVE_DIRECTORY)
  if (await directoryExists(appNative)) await linkDirectory(join(stageRoot, 'app-native'), appNative, stageRoot)
  else await removeStaged(join(stageRoot, 'app-native'), stageRoot)
  // windows/app.manifest, or the default one when the app has none, staged where CMakeLists.txt links it from.
  const appManifestPath = join(root, APP_MANIFEST_PATH)
  const source = (await fileExists(appManifestPath)) ? await readFile(appManifestPath, 'utf8') : appManifest(config.appId, config.version)
  const manifest = cmakeModules.some((module) => module.lib === 'NitroDesktop') ? withCommonControls(source) : source
  // One per architecture, as the executable's manifest names its architecture.
  await writeChanged(join(generated, appManifestFileName('x64')), manifestForArch(manifest, 'x64'))
  await writeChanged(join(generated, appManifestFileName('arm64')), manifestForArch(manifest, 'arm64'))
  const icon = config.icon === undefined ? undefined : await readAppIcon(root, config.icon)
  const iconPath = join(generated, 'app.ico')
  if (icon !== undefined) await writeFile(iconPath, icon.ico)
  await writeChanged(
    join(generated, 'app.rc'),
    resourceScript({
      executableName: config.name,
      displayName: config.displayName,
      version: config.version,
      icon: icon && { path: iconPath, hash: createHash('sha256').update(icon.ico).digest('hex') },
    }),
  )
  const coreVersion = resolved.get('nitro-ui-core')?.version ?? '0.0.0'
  await writeChanged(join(stageRoot, 'CMakeLists.txt'), cmakeLists({ executableName: config.name, coreVersion: coreVersion, modules: cmakeModules }))
  const expectedGenerated = new Set([
    ...discovery.modules.map((module) => module.lib),
    'cppwinrt',
    'NitroWindowsModules.cpp',
    'app.rc',
    ...(icon === undefined ? [] : ['app.ico']),
    appManifestFileName('x64'),
    appManifestFileName('arm64'),
  ])
  await pruneEntries(generated, expectedGenerated, stageRoot)

  let toolchain: PrepareResult['toolchain']
  if (process.platform === 'win32' && options.skipToolchain !== true) {
    const host = await hostArch()
    const arch = options.arch ?? host
    const dev = await developerEnvironment(devEnvironmentCachePath(stageRoot, arch), arch, host)
    const kitsRoot = await windowsKitsRoot()
    const sdkVersion = (await installedWindowsSdks(kitsRoot, arch))[0]
    if (sdkVersion === undefined) {
      throw new Error(`No complete Windows SDK${arch === 'arm64' ? ' with ARM64 libraries' : ''} is installed. Run \`nitro-ui-windows doctor\`.`)
    }
    await writeChanged(join(stageRoot, toolchainFileName(arch)), toolchainFile(dev.llvmBin, { root: kitsRoot, version: sdkVersion }, arch))
    await prepareWindowsAppSdk({ root: root, stageRoot: stageRoot, sdkVersion: sdkVersion, widgets: discovery.modules.some((module) => module.packageName === 'nitro-ui-widgets'), verbose: options.verbose })
    toolchain = { dev: dev, sdkVersion: sdkVersion, arch: arch }
  } else if (options.quiet !== true && options.skipToolchain !== true) {
    console.log(`Not on Windows: wrote ${displayPath(stageRoot)} without the toolchain file or the Windows App SDK.`)
  }

  if (options.quiet !== true) console.log(prepareSummary(config, discovery.modules, stubs))
  return { config: config, stageRoot: stageRoot, modules: discovery.modules, widgets: widgets, stubs: stubs, toolchain: toolchain, packages: packages }
}
