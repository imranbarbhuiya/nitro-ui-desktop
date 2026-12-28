import { realpathSync } from 'node:fs'
import { chmod, copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { directoryExists, displayPath, fileExists, isMissingFile, writeChanged } from '#tooling/files'
import { packageDirectory } from '#tooling/packageDirectory'
import type { WidgetDeclaration } from '#tooling/widgetSource'
import { showNothing, stripAnsi } from '#tooling/toolOutput'
import { CommandFailedError, run, runCapture, runLines, runQuiet } from '#tooling/run'
import { escapeXml, type ResolvedMacOSConfig } from './config'
import { resolutionRoots } from './packageDirectory'
import { prepareMacOS } from './prepare'
import { verifyMacOSToolchain } from './toolchain'
import { bundleWidgets, WIDGET_PRODUCT, type MacWidgets } from './widgets'
import { actoolOutput, binaryEditOutput, codesignOutput, compilerDiagnostics } from './toolOutput'

export type BuildArch = 'arm64' | 'x86_64'
type BuildConfiguration = 'debug' | 'release'

interface BuildOptions {
  root: string
  release: boolean
  arch?: BuildArch
  jobs?: number
  scratchPath?: string
  clean?: boolean
  signIdentity?: string
  /** Replaces the app's `.env` files. */
  envFile?: string
  verbose?: boolean
}

interface BuildResult {
  appBundlePath: string
  executablePath: string
  config: ResolvedMacOSConfig
}

function defaultArch(): BuildArch {
  return process.arch === 'x64' ? 'x86_64' : 'arm64'
}

export function parseArch(value: string | undefined): BuildArch {
  if (value === undefined) return defaultArch()
  if (value === 'arm64' || value === 'x86_64') return value
  throw new Error(`Unsupported architecture "${value}". Use "arm64" or "x86_64".`)
}

export function parseJobs(value: string | undefined): number | undefined {
  if (value === undefined) return undefined
  const parsed = Number(value)
  if (Number.isInteger(parsed) === false || parsed < 1) {
    throw new Error(`Invalid --jobs value "${value}". Expected a positive integer.`)
  }
  return parsed
}

async function compileStaticFrameworkIncremental(options: {
  root: string
  frameworkSource: string
  objectFile: string
  flagsStampPath: string
  arch: BuildArch
  minimumMacOS: string
  nativeDirectory: string
  verbose?: boolean
}): Promise<string> {
  const { root, frameworkSource, objectFile, flagsStampPath, arch, minimumMacOS, nativeDirectory, verbose } = options
  const hermesGeneratedInclude = join(nativeDirectory, 'nitro-hermes/Generated/include')
  const hermesInclude = join(nativeDirectory, 'nitro-hermes/hermes/include')
  const runtimeCxxInclude = join(nativeDirectory, 'nitro-ui-runtime/Sources/NitroUIRuntimeCxx/include')

  const command = [
    'xcrun',
    'clang',
    '-c',
    '-O3',
    '-w',
    '-arch',
    arch,
    `-mmacosx-version-min=${minimumMacOS}`,
    '-fno-modules',
    '-DSTATIC_HERMES',
    '-DNDEBUG',
    '-fno-strict-aliasing',
    '-fno-strict-overflow',
    '-I',
    hermesGeneratedInclude,
    '-I',
    hermesInclude,
    '-I',
    runtimeCxxInclude,
    '-o',
    objectFile,
    frameworkSource,
  ]

  const flagsSignature = JSON.stringify({ arch: arch, minimumMacOS: minimumMacOS, includes: [hermesGeneratedInclude, hermesInclude, runtimeCxxInclude] })
  let upToDate = false
  try {
    const [srcStat, objStat, prevFlags] = await Promise.all([
      stat(frameworkSource),
      stat(objectFile),
      readFile(flagsStampPath, 'utf8'),
    ])
    if (objStat.mtimeMs >= srcStat.mtimeMs && prevFlags === flagsSignature) {
      upToDate = true
    }
  } catch (error) {
    if (isMissingFile(error) === false) throw error
  }

  if (upToDate === false) {
    await run(command, { cwd: root, verbose: verbose })
    await writeChanged(flagsStampPath, flagsSignature)
  }
  return objectFile
}

async function compileAssetCatalogIfNonEmpty(options: {
  root: string
  assetCatalogPath: string
  resourcesDir: string
  minimumMacOS: string
  verbose?: boolean
}): Promise<void> {
  const { root, assetCatalogPath, resourcesDir, minimumMacOS, verbose } = options
  if ((await directoryExists(assetCatalogPath)) === false) return
  const entries = await readdir(assetCatalogPath)
  const hasAssets = entries.some((entry) => entry.endsWith('.imageset') || entry.endsWith('.dataset'))
  if (hasAssets === false) return
  await runQuiet(
    [
      'xcrun',
      'actool',
      '--output-format',
      'human-readable-text',
      '--warnings',
      '--notices',
      '--errors',
      '--compile',
      resourcesDir,
      '--platform',
      'macosx',
      '--minimum-deployment-target',
      minimumMacOS,
      assetCatalogPath,
    ],
    { cwd: root, verbose: verbose, filter: actoolOutput },
  )
}

/** Files from macos/config.json copied into or signed with the app; each falls back to its default path when that exists. */
interface BundleInputs {
  icon?: string
  infoPlist?: string
  entitlements?: string
}

/**
 * Resolves a path set in macos/config.json, or the default path when the field is not set.
 * A configured path that doesn't exist is an error, so a typo can't silently ship an app without its entitlements.
 */
async function resolveConfiguredFile(
  root: string,
  field: keyof BundleInputs,
  configured: string | undefined,
  defaultPath: string,
): Promise<string | undefined> {
  if (configured === undefined) {
    const path = join(root, defaultPath)
    return (await fileExists(path)) ? path : undefined
  }
  const path = resolve(root, configured)
  // An icon can also be an .iconset directory.
  const exists = (await fileExists(path)) || (field === 'icon' && (await directoryExists(path)))
  if (exists === false) {
    throw new Error(`macos/config.json sets ${field} to "${configured}", but ${displayPath(path)} does not exist.`)
  }
  return path
}

export async function resolveBundleInputs(root: string, config: ResolvedMacOSConfig): Promise<BundleInputs> {
  const [icon, infoPlist, entitlements] = await Promise.all([
    resolveConfiguredFile(root, 'icon', config.icon, 'macos/AppIcon.icns'),
    resolveConfiguredFile(root, 'infoPlist', config.infoPlist, 'macos/Info.plist'),
    resolveConfiguredFile(root, 'entitlements', config.entitlements, 'macos/Entitlements.plist'),
  ])
  return { icon: icon, infoPlist: infoPlist, entitlements: entitlements }
}

/** The .icns made from a .png icon, reused until the .png changes. */
const PNG_ICON_CACHE = '.nitro/macos/icon/AppIcon.icns'

export async function convertPngIcon(options: { root: string; iconSource: string; verbose?: boolean }): Promise<void> {
  const { root, iconSource, verbose } = options
  const cached = join(root, PNG_ICON_CACHE)
  const stampPath = `${cached}.source`
  const source = await stat(iconSource)
  const stamp = JSON.stringify({ path: iconSource, size: source.size, modified: source.mtimeMs })
  let previous: string | undefined
  try {
    previous = await readFile(stampPath, 'utf8')
  } catch (error) {
    if (isMissingFile(error) === false) throw error
  }
  if (previous === stamp && (await fileExists(cached))) return

  const tempDir = await mkdtemp(join(tmpdir(), 'nitro-macos-icon-'))
  try {
    const iconsetDir = join(tempDir, 'AppIcon.iconset')
    await mkdir(iconsetDir, { recursive: true })
    const sizes: { name: string; pixels: number }[] = [
      { name: 'icon_16x16.png', pixels: 16 },
      { name: 'icon_16x16@2x.png', pixels: 32 },
      { name: 'icon_32x32.png', pixels: 32 },
      { name: 'icon_32x32@2x.png', pixels: 64 },
      { name: 'icon_128x128.png', pixels: 128 },
      { name: 'icon_128x128@2x.png', pixels: 256 },
      { name: 'icon_256x256.png', pixels: 256 },
      { name: 'icon_256x256@2x.png', pixels: 512 },
      { name: 'icon_512x512.png', pixels: 512 },
      { name: 'icon_512x512@2x.png', pixels: 1024 },
    ]
    await Promise.all(
      sizes.map((size) =>
        // sips echoes the source and output paths of every resize.
        runQuiet(['sips', '-z', String(size.pixels), String(size.pixels), iconSource, '--out', join(iconsetDir, size.name)], {
          cwd: root,
          verbose: verbose,
          filter: showNothing,
        }),
      ),
    )
    await mkdir(dirname(cached), { recursive: true })
    await runQuiet(['iconutil', '-c', 'icns', iconsetDir, '-o', cached], { cwd: root, verbose: verbose })
    await writeChanged(stampPath, stamp)
  } finally {
    await rm(tempDir, { recursive: true, force: true })
  }
}

async function installAppIcon(options: {
  root: string
  iconSource: string | undefined
  resourcesDir: string
  verbose?: boolean
}): Promise<boolean> {
  const { root, iconSource, resourcesDir, verbose } = options
  if (iconSource === undefined) return false

  const icnsDestination = join(resourcesDir, 'AppIcon.icns')
  const ext = extname(iconSource).toLowerCase()
  if (ext === '.icns') {
    await copyFile(iconSource, icnsDestination)
    return true
  }
  if (ext === '.iconset' && (await directoryExists(iconSource))) {
    await runQuiet(['iconutil', '-c', 'icns', iconSource, '-o', icnsDestination], { cwd: root, verbose: verbose })
    return true
  }
  if (ext === '.png') {
    await convertPngIcon({ root: root, iconSource: iconSource, verbose: verbose })
    await copyFile(join(root, PNG_ICON_CACHE), icnsDestination)
    return true
  }
  throw new Error(`Unsupported icon format "${iconSource}". Provide a .icns, .iconset directory, or .png file.`)
}

/** Runs `plutil <action> <keyPath> ...value <plistPath>`, throwing with plutil's message when it fails. */
async function editPlist(plistPath: string, action: '-replace' | '-insert', keyPath: string, value: string[], cwd: string): Promise<void> {
  const result = await runCapture(['plutil', action, keyPath, ...value, plistPath], { cwd: cwd })
  if (result.exitCode !== 0) {
    const details = result.stderr.trim() || result.stdout.trim()
    throw new Error(`plutil failed setting ${keyPath}: ${details}`)
  }
}

async function setPlistString(plistPath: string, key: string, value: string, cwd: string): Promise<void> {
  await editPlist(plistPath, '-replace', key, ['-string', value], cwd)
}

async function hasPlistValue(plistPath: string, keyPath: string, cwd: string): Promise<boolean> {
  const result = await runCapture(['plutil', '-extract', keyPath, 'xml1', '-o', '-', plistPath], { cwd: cwd })
  return result.exitCode === 0
}

/** The array or dictionary at `keyPath`, or `undefined` when the plist doesn't have it. */
async function readPlistCollection(plistPath: string, keyPath: string, cwd: string): Promise<unknown> {
  const result = await runCapture(['plutil', '-extract', keyPath, 'json', '-o', '-', plistPath], { cwd: cwd })
  if (result.exitCode !== 0) return undefined
  const value: unknown = JSON.parse(result.stdout)
  return value
}

const DEV_SERVER_BONJOUR_SERVICE = '_nitroui._tcp'

/**
 * Lets the Debug app reach a dev server over plain HTTP on the local network and find dev servers with Bonjour, like
 * the NitroUI iOS template. Release builds never connect to a dev server, so their Info.plist gets none of this.
 * Values already in the app's Info.plist are kept.
 */
async function addDevServerAccess(plistPath: string, cwd: string): Promise<void> {
  if ((await hasPlistValue(plistPath, 'NSAppTransportSecurity', cwd)) === false) {
    await editPlist(plistPath, '-insert', 'NSAppTransportSecurity', ['-dictionary'], cwd)
  }
  await editPlist(plistPath, '-replace', 'NSAppTransportSecurity.NSAllowsLocalNetworking', ['-bool', 'YES'], cwd)
  const services = await readPlistCollection(plistPath, 'NSBonjourServices', cwd)
  if (services === undefined) {
    await editPlist(plistPath, '-insert', 'NSBonjourServices', ['-json', JSON.stringify([DEV_SERVER_BONJOUR_SERVICE])], cwd)
  } else if (Array.isArray(services) && services.includes(DEV_SERVER_BONJOUR_SERVICE) === false) {
    await editPlist(plistPath, '-insert', 'NSBonjourServices', ['-string', DEV_SERVER_BONJOUR_SERVICE, '-append'], cwd)
  }
  if ((await hasPlistValue(plistPath, 'NSLocalNetworkUsageDescription', cwd)) === false) {
    await editPlist(plistPath, '-insert', 'NSLocalNetworkUsageDescription', ['-string', 'Find NitroUI dev servers on your network.'], cwd)
  }
}

export async function syncInfoPlist(options: {
  root: string
  config: Pick<ResolvedMacOSConfig, 'name' | 'product' | 'bundleId' | 'version' | 'buildNumber' | 'minimumMacOS' | 'scheme'>
  sourcePlist: string | undefined
  plistDestination: string
  hasIcon: boolean
  release: boolean
  /** Where the app and its widgets share data. */
  widgetData?: WidgetData
}): Promise<void> {
  const { root, config, sourcePlist, plistDestination, hasIcon } = options
  if (sourcePlist !== undefined) {
    await copyFile(sourcePlist, plistDestination)
  } else {
    const generated = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSPrincipalClass</key>
  <string>NSApplication</string>
</dict>
</plist>
`
    await writeChanged(plistDestination, generated)
  }

  await setPlistString(plistDestination, 'CFBundleName', config.name, root)
  await setPlistString(plistDestination, 'CFBundleDisplayName', config.name, root)
  await setPlistString(plistDestination, 'CFBundleExecutable', config.product, root)
  await setPlistString(plistDestination, 'CFBundleIdentifier', config.bundleId, root)
  await setPlistString(plistDestination, 'CFBundleShortVersionString', config.version, root)
  await setPlistString(plistDestination, 'CFBundleVersion', config.buildNumber, root)
  await setPlistString(plistDestination, 'LSMinimumSystemVersion', config.minimumMacOS, root)
  if (hasIcon) {
    await setPlistString(plistDestination, 'CFBundleIconFile', 'AppIcon', root)
  }
  if (options.widgetData !== undefined) {
    await setPlistString(plistDestination, options.widgetData.key, options.widgetData.value, root)
    // Without it in the app and the extension, macOS doesn't register the extension.
    await editPlist(plistDestination, '-replace', 'CFBundleSupportedPlatforms', ['-json', '["MacOSX"]'], root)
  }
  if (config.scheme !== undefined && (await hasPlistValue(plistDestination, 'CFBundleURLTypes', root)) === false) {
    const types = [{ CFBundleURLName: config.bundleId, CFBundleURLSchemes: [config.scheme] }]
    await editPlist(plistDestination, '-insert', 'CFBundleURLTypes', ['-json', JSON.stringify(types)], root)
  }
  if (options.release === false) await addDevServerAccess(plistDestination, root)
}

/** The Info.plist key and value that tell native code where the app and its widgets share data. */
interface WidgetData {
  key: 'NitroUIAppGroup' | 'NitroUIWidgetData'
  value: string
}

/**
 * macOS opens an App Group's container only to apps its team signed, so other builds share a directory in the app's
 * Application Support, which the extension's sandbox may read.
 */
export function widgetDataLocation(config: Pick<ResolvedMacOSConfig, 'appGroup' | 'bundleId'>, signed: boolean): WidgetData {
  if (signed && config.appGroup !== undefined) return { key: 'NitroUIAppGroup', value: config.appGroup }
  return { key: 'NitroUIWidgetData', value: `Library/Application Support/${config.bundleId}/NitroWidgets` }
}

function plistDocument(body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${body}
</dict>
</plist>
`
}

/**
 * The widget extension's CFBundleVersion. macOS keeps the widget list it read for a version, so a local build gets a new
 * version whenever the declarations change. A signed build uses `buildNumber`, which has to match the app's.
 */
export function widgetBuildVersion(buildNumber: string, declarations: readonly WidgetDeclaration[], signed: boolean): string {
  if (signed) return buildNumber
  const hash = Bun.hash.crc32(JSON.stringify(declarations)) % 1_000_000
  return [...buildNumber.split('.').slice(0, 2), hash].join('.')
}

/** The widget extension's Info.plist. */
export function widgetInfoPlist(
  config: Pick<ResolvedMacOSConfig, 'name' | 'bundleId' | 'version' | 'minimumMacOS'>,
  data: WidgetData,
  buildVersion: string,
): string {
  const strings: Record<string, string> = {
    CFBundleDevelopmentRegion: 'en',
    CFBundleDisplayName: config.name,
    CFBundleExecutable: WIDGET_PRODUCT,
    CFBundleIdentifier: `${config.bundleId}.widgets`,
    CFBundleInfoDictionaryVersion: '6.0',
    CFBundleName: WIDGET_PRODUCT,
    CFBundlePackageType: 'XPC!',
    CFBundleShortVersionString: config.version,
    CFBundleVersion: buildVersion,
    LSMinimumSystemVersion: config.minimumMacOS,
    [data.key]: data.value,
  }
  const entries = Object.entries(strings).map(([key, value]) => `  <key>${key}</key>\n  <string>${escapeXml(value)}</string>`)
  return plistDocument(`${entries.join('\n')}
  <key>CFBundleSupportedPlatforms</key>
  <array>
    <string>MacOSX</string>
  </array>
  <key>NSExtension</key>
  <dict>
    <key>NSExtensionPointIdentifier</key>
    <string>com.apple.widgetkit-extension</string>
  </dict>`)
}

/** The widget extension's entitlements. WidgetKit runs only sandboxed extensions. */
export function widgetEntitlements(data: WidgetData, networking: boolean): string {
  const entries = ['  <key>com.apple.security.app-sandbox</key>\n  <true/>']
  if (networking) entries.push('  <key>com.apple.security.network.client</key>\n  <true/>')
  const [key, value] = data.key === 'NitroUIAppGroup'
    ? ['com.apple.security.application-groups', data.value]
    : ['com.apple.security.temporary-exception.files.home-relative-path.read-only', `/${data.value}/`]
  entries.push(`  <key>${key}</key>\n  <array>\n    <string>${escapeXml(value)}</string>\n  </array>`)
  return plistDocument(entries.join('\n'))
}

/** The app's entitlements with the App Group added, so it can open the container it shares with its widgets. */
async function addAppGroupEntitlement(options: { root: string; source: string | undefined; appGroup: string; destination: string }): Promise<void> {
  const { root, source, appGroup, destination } = options
  await writeFile(destination, source === undefined ? plistDocument('') : await readFile(source, 'utf8'))
  // plutil reads dots as key path separators unless they are escaped.
  const key = 'com\\.apple\\.security\\.application-groups'
  const groups = await readPlistCollection(destination, key, root)
  if (groups === undefined) await editPlist(destination, '-insert', key, ['-json', JSON.stringify([appGroup])], root)
  else if (Array.isArray(groups) && groups.includes(appGroup) === false) await editPlist(destination, '-insert', key, ['-string', appGroup, '-append'], root)
}

/** Puts the built widget extension into the app's PlugIns and signs it, which has to happen before the app is signed. */
async function installWidgetExtension(options: {
  root: string
  config: ResolvedMacOSConfig
  widgets: MacWidgets
  data: WidgetData
  binary: string
  bundleFile: string
  bundleDir: string
  contentsDir: string
  sdkVersion: string
  release: boolean
  identity?: string
  verbose?: boolean
}): Promise<void> {
  const { root, config, data, release, verbose } = options
  const extension = join(options.contentsDir, 'PlugIns', `${WIDGET_PRODUCT}.appex`)
  const contents = join(extension, 'Contents')
  const executable = join(contents, 'MacOS', WIDGET_PRODUCT)
  await mkdir(dirname(executable), { recursive: true })
  await mkdir(join(contents, 'Resources'), { recursive: true })
  await copyFile(options.binary, executable)
  await stampBuildSdk({ root: root, binary: executable, minimumMacOS: config.minimumMacOS, sdkVersion: options.sdkVersion, verbose: verbose })
  if (release) await runQuiet(['xcrun', 'strip', '-rSTx', executable], { cwd: root, verbose: verbose, filter: binaryEditOutput })
  await chmod(executable, 0o755)
  await copyFile(options.bundleFile, join(contents, 'Resources', basename(options.bundleFile)))
  const buildVersion = widgetBuildVersion(config.buildNumber, options.widgets.declarations, options.identity !== undefined)
  await writeFile(join(contents, 'Info.plist'), widgetInfoPlist(config, data, buildVersion))
  const entitlements = join(options.bundleDir, 'widgets.entitlements')
  await writeFile(entitlements, widgetEntitlements(data, options.widgets.networking))
  await signAppBundle({ root: root, appBundlePath: extension, identity: options.identity, entitlementsPath: entitlements, verbose: verbose })
}

/** Stamps the active macOS SDK version onto the binary so AppKit uses its current appearance (e.g. Liquid Glass). */
async function stampBuildSdk(options: {
  root: string
  binary: string
  minimumMacOS: string
  sdkVersion: string
  verbose?: boolean
}): Promise<void> {
  const { root, binary, minimumMacOS, sdkVersion, verbose } = options
  await runQuiet(
    ['xcrun', 'vtool', '-set-build-version', 'macos', minimumMacOS, sdkVersion, '-replace', '-output', binary, binary],
    { cwd: root, verbose: verbose, filter: binaryEditOutput },
  )
}

async function signAppBundle(options: {
  root: string
  appBundlePath: string
  identity?: string
  entitlementsPath?: string
  /** The app holds an extension that is already signed, with its own entitlements. */
  hasExtension?: boolean
  verbose?: boolean
}): Promise<void> {
  const { root, appBundlePath, identity, entitlementsPath, verbose } = options
  const args = ['codesign', '--force']
  // --deep would sign the extension again with the app's entitlements.
  if (options.hasExtension !== true) args.push('--deep')
  if (identity !== undefined) {
    args.push('--options', 'runtime', '--timestamp')
  }
  if (entitlementsPath !== undefined) {
    args.push('--entitlements', entitlementsPath)
  }
  args.push('--sign', identity ?? '-', appBundlePath)
  await runQuiet(args, { cwd: root, verbose: verbose, filter: codesignOutput })
  if (identity !== undefined) {
    await runQuiet(['codesign', '--verify', '--deep', '--strict', appBundlePath], { cwd: root, verbose: verbose })
  }
}

/** Whether a source file belongs to the app itself, rather than to a package, staged copy, or generated code. */
function isAppSource(file: string, root: string): boolean {
  let path: string
  try {
    path = relative(realpathSync(root), realpathSync(resolve(root, file)))
  } catch {
    return false
  }
  if (path === '' || path.startsWith('..') || isAbsolute(path)) return false
  const parts = path.split(sep)
  return parts.includes('node_modules') === false && parts.includes('.nitro') === false && path.includes(`nitrogen${sep}generated`) === false
}

/**
 * Runs `swift build` showing one progress line instead of its output. On success it prints only warnings in the app's own
 * sources; on failure it prints every error. Either way the full output is saved to `.nitro/macos/logs/build-<configuration>.log`.
 */
async function runSwiftBuild(command: string[], root: string, configuration: BuildConfiguration, part?: 'widgets'): Promise<void> {
  const subject = part === undefined ? 'native code' : 'the widget extension'
  const label = `Compiling ${subject} (${configuration})`
  const interactive = process.stdout.isTTY === true
  const started = performance.now()
  // Without a terminal, a progress line can't be redrawn, so CI logs get one line up front instead.
  if (interactive) process.stdout.write(`${label}...`)
  else console.log(`${label}...`)
  const { status, output } = await runLines(command, {
    cwd: root,
    onLine: (line) => {
      const step = interactive ? /^\[(\d+) ?\/ ?(\d+)\]/.exec(stripAnsi(line)) : null
      if (step !== null) process.stdout.write(`\r\u001B[2K${label}... ${step[1]}/${step[2]}`)
    },
  })
  if (interactive) process.stdout.write('\r\u001B[2K')

  const logPath = join(root, '.nitro/macos/logs', `build-${part === undefined ? '' : `${part}-`}${configuration}.log`)
  await mkdir(join(root, '.nitro/macos/logs'), { recursive: true })
  await writeFile(logPath, `${stripAnsi(output)}\n`)

  const diagnostics = compilerDiagnostics(output)
  if (status !== 0) {
    const errors = diagnostics.filter((diagnostic) => diagnostic.severity === 'error')
    console.error(errors.length === 0 ? stripAnsi(output).trimEnd() : errors.map((error) => error.text).join('\n\n'))
    console.error(`\nFull compiler output: ${displayPath(logPath)}`)
    throw new CommandFailedError(command, status)
  }
  console.log(`Compiled ${subject} (${configuration}) in ${((performance.now() - started) / 1000).toFixed(1)}s`)
  const warnings = diagnostics.filter(
    (diagnostic) => diagnostic.severity === 'warning' && diagnostic.file !== undefined && isAppSource(diagnostic.file, root),
  )
  if (warnings.length > 0) console.warn(warnings.map((warning) => warning.text).join('\n\n'))
}

/**
 * Deletes a custom `--scratch-path` for `--clean`. It must be a SwiftPM build directory, so a mistyped path such as
 * `--scratch-path .` can't delete the app.
 */
export async function cleanScratchDirectory(scratchDir: string, root: string): Promise<void> {
  if ((await directoryExists(scratchDir)) === false) return
  const fromScratch = relative(await realpath(scratchDir), await realpath(root))
  const containsApp = fromScratch === '' || (fromScratch !== '..' && fromScratch.startsWith(`..${sep}`) === false && isAbsolute(fromScratch) === false)
  if (containsApp || (await fileExists(join(scratchDir, 'workspace-state.json'))) === false) {
    throw new Error(`Not cleaning ${displayPath(scratchDir)}: it isn't a SwiftPM build directory. Delete it yourself or pass another --scratch-path.`)
  }
  await rm(scratchDir, { recursive: true, force: true })
}

export async function buildMacOS(options: BuildOptions): Promise<BuildResult> {
  const { root, release, verbose } = options
  const configuration: BuildConfiguration = release ? 'release' : 'debug'
  const arch = options.arch ?? defaultArch()

  const toolchain = await verifyMacOSToolchain(root)
  const prepared = await prepareMacOS(root, { clean: options.clean, includeDev: release === false, envFile: options.envFile })
  const { config, nativeDirectory, widgets } = prepared
  const bundleInputs = await resolveBundleInputs(root, config)

  const macosDir = join(root, 'macos')
  const stageDir = join(root, '.nitro/macos')
  const scratchDir = options.scratchPath !== undefined ? resolve(root, options.scratchPath) : join(stageDir, 'build')
  // prepare's clean covers the default scratch directory.
  if (options.clean === true && options.scratchPath !== undefined) await cleanScratchDirectory(scratchDir, root)
  const bundleDir = join(stageDir, 'bundle', configuration)
  await mkdir(bundleDir, { recursive: true })

  const bundlerDir = packageDirectory('nitro-ui-bundler', resolutionRoots(root))
  const preloadPath = resolve(import.meta.dir, 'preload.ts')
  const workerPath = resolve(import.meta.dir, 'bundleWorker.ts')
  const entryPath = resolve(root, config.entry)
  const assetCatalogPath = join(bundleDir, 'NitroUIImages.xcassets')

  const bundleResourceName = release ? 'main.hbc' : 'main.js'
  const bundleFile = join(bundleDir, bundleResourceName)
  const frameworkSource = release ? join(bundleDir, 'NitroUIFramework.c') : undefined
  // Kept next to the bundle, outside the app, like the iOS build keeps it in DERIVED_FILE_DIR.
  const sourceMapFile = release ? join(bundleDir, 'main.hbc.map') : undefined

  const workerArgs = [
    process.execPath,
    '--preload',
    preloadPath,
    workerPath,
    '--bundler',
    bundlerDir,
    '--mode',
    configuration,
    '--entry',
    entryPath,
    '--output',
    bundleFile,
    '--asset-catalog',
    assetCatalogPath,
    '--react-compiler',
    String(config.reactCompiler),
    '--root',
    resolve(root),
    '--plugins',
    JSON.stringify(config.bundlerPlugins),
  ]
  if (options.envFile !== undefined) workerArgs.push('--env-file', options.envFile)
  if (frameworkSource !== undefined && sourceMapFile !== undefined) {
    workerArgs.push('--framework-source', frameworkSource, '--sourcemap-output', sourceMapFile)
  }

  const swiftBaseArgs = [
    'swift',
    'build',
    '-c',
    configuration,
    '--arch',
    arch,
    '--package-path',
    macosDir,
    '--scratch-path',
    scratchDir,
  ]
  // SwiftPM reports where the executable goes while the JS bundles, instead of after the native build.
  const binPath = runCapture([...swiftBaseArgs, '--show-bin-path'], { cwd: root })

  try {
    await run(workerArgs, {
      cwd: root,
      verbose: verbose,
      env: {
        ...process.env,
        NITRO_UI_MACOS_BUNDLER_DIRECTORY: bundlerDir,
      },
    })
  } catch (error) {
    await binPath.catch(() => undefined)
    throw error
  }
  const binPathResult = await binPath

  const swiftBuildArgs = [...swiftBaseArgs]
  if (options.jobs !== undefined) {
    swiftBuildArgs.push('-j', String(options.jobs))
  }
  swiftBuildArgs.push('--product', config.product)
  if (frameworkSource !== undefined) {
    const objectFile = await compileStaticFrameworkIncremental({
      root: root,
      frameworkSource: frameworkSource,
      objectFile: join(bundleDir, `NitroUIFramework-${arch}.o`),
      flagsStampPath: join(bundleDir, `NitroUIFramework-${arch}.flags`),
      arch: arch,
      minimumMacOS: config.minimumMacOS,
      nativeDirectory: nativeDirectory,
      verbose: verbose,
    })
    swiftBuildArgs.push('-Xlinker', objectFile, '-Xlinker', '-dead_strip')
  }

  try {
    if (verbose === true) {
      await run(swiftBuildArgs, { cwd: root, verbose: verbose })
    } else {
      await runSwiftBuild(swiftBuildArgs, root, configuration)
    }
    if (widgets !== undefined) {
      const widgetBuildArgs = [...swiftBaseArgs, ...(options.jobs === undefined ? [] : ['-j', String(options.jobs)]), '--product', WIDGET_PRODUCT]
      if (release) widgetBuildArgs.push('-Xlinker', '-dead_strip')
      if (verbose === true) await run(widgetBuildArgs, { cwd: root, verbose: verbose })
      else await runSwiftBuild(widgetBuildArgs, root, configuration, 'widgets')
    }
  } catch (error) {
    if ((error instanceof CommandFailedError) === false) throw error
    const thirdParty = prepared.includedModules.filter((module) => module.overlay === false && module.packageName !== 'nitro-ui-desktop')
    const hint = thirdParty.length === 0 ? '' : ` If they are in a native module that doesn't support macOS, add its package to nativeModules.exclude in macos/config.json (linked: ${thirdParty.map((module) => module.packageName).join(', ')}).`
    throw new Error(`macOS native build failed. See the Swift compiler diagnostics above.${hint}`, { cause: error })
  }

  if (binPathResult.exitCode !== 0 || binPathResult.stdout.trim() === '') {
    throw new Error(`Could not determine Swift build output directory: ${binPathResult.stderr.trim()}`)
  }
  const binarySource = join(binPathResult.stdout.trim(), config.product)
  if ((await fileExists(binarySource)) === false) {
    throw new Error(`Expected built executable at ${binarySource}, but it was not found.`)
  }

  const outputDir = join(macosDir, 'build', configuration)
  const appBundlePath = join(outputDir, `${config.name}.app`)
  const contentsDir = join(appBundlePath, 'Contents')
  const macOSBinDir = join(contentsDir, 'MacOS')
  const resourcesDir = join(contentsDir, 'Resources')

  await rm(appBundlePath, { recursive: true, force: true })
  await mkdir(macOSBinDir, { recursive: true })
  await mkdir(resourcesDir, { recursive: true })

  const executablePath = join(macOSBinDir, config.product)
  await copyFile(binarySource, executablePath)
  await stampBuildSdk({
    root: root,
    binary: executablePath,
    minimumMacOS: config.minimumMacOS,
    sdkVersion: toolchain.sdkVersion,
    verbose: verbose,
  })
  if (release) {
    // The unstripped executable stays in the SwiftPM build directory for symbolicating crashes.
    await runQuiet(['xcrun', 'strip', '-rSTx', executablePath], { cwd: root, verbose: verbose, filter: binaryEditOutput })
  }
  await chmod(executablePath, 0o755)

  await copyFile(bundleFile, join(resourcesDir, bundleResourceName))
  const widgetData = widgets === undefined ? undefined : widgetDataLocation(config, options.signIdentity !== undefined)
  const hasIcon = await installAppIcon({ root: root, iconSource: bundleInputs.icon, resourcesDir: resourcesDir, verbose: verbose })
  await syncInfoPlist({
    root: root,
    config: config,
    sourcePlist: bundleInputs.infoPlist,
    plistDestination: join(contentsDir, 'Info.plist'),
    hasIcon: hasIcon,
    release: release,
    widgetData: widgetData,
  })
  await compileAssetCatalogIfNonEmpty({
    root: root,
    assetCatalogPath: assetCatalogPath,
    resourcesDir: resourcesDir,
    minimumMacOS: config.minimumMacOS,
    verbose: verbose,
  })

  let entitlements = bundleInputs.entitlements
  if (widgets !== undefined && widgetData !== undefined) {
    if (widgetData.key === 'NitroUIAppGroup') {
      entitlements = join(bundleDir, 'app.entitlements')
      await addAppGroupEntitlement({ root: root, source: bundleInputs.entitlements, appGroup: widgetData.value, destination: entitlements })
    }
    await installWidgetExtension({
      root: root,
      config: config,
      widgets: widgets,
      data: widgetData,
      binary: join(binPathResult.stdout.trim(), WIDGET_PRODUCT),
      bundleFile: await bundleWidgets({ root: root, config: config, release: release, directory: bundleDir, envFile: options.envFile }),
      bundleDir: bundleDir,
      contentsDir: contentsDir,
      sdkVersion: toolchain.sdkVersion,
      release: release,
      identity: options.signIdentity,
      verbose: verbose,
    })
  }
  await signAppBundle({
    root: root,
    appBundlePath: appBundlePath,
    identity: options.signIdentity,
    entitlementsPath: entitlements,
    hasExtension: widgets !== undefined,
    verbose: verbose,
  })

  console.log(`Built ${displayPath(appBundlePath)} (${configuration}, ${arch})`)
  return {
    appBundlePath: appBundlePath,
    executablePath: executablePath,
    config: config,
  }
}
