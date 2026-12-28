import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { basename, join, relative, win32 } from 'node:path'
import { deflateSync } from 'node:zlib'
import { z } from 'zod'
import { directoryExists, displayPath, fileExists, isMissingFile } from '#tooling/files'
import { CommandFailedError, runCapture, runQuiet } from '#tooling/run'
import { widgetDeclarationSchema, type WidgetDeclaration } from '#tooling/widgetSource'
import { hostArch, isArm64X, libraryFolder, PE_MACHINES, peLoadsAs, peMachine, runtimeIdentifier, type WindowsArch } from './arch'
import { buildOutputAllowlist, type BuildResult, buildWindows, cliVersion, executablePath, outputHashes, outputStamp, outputStampPath, outputStampProblem } from './build'
import { comClassId } from './comClassId'
import { readWindowsConfig, type ResolvedWindowsConfig } from './config'
import { publisherDisplayName } from './distinguishedName'
import { devEnvironmentCachePath, STAGE_DIRECTORY } from './prepare'
import { importedNames, inspectSigner, removeLeftoverImports, signCommand, takeCertPassword, withSigner, type Signer, type Signing } from './signing'
import { acquireSigningLock } from './signingLock'
import { PACKAGING_TOOLS } from './doctor'
import { developerEnvironment, installedWindowsSdks, vsCppComponentName, windowsKitsRoot } from './toolchain'
import { crtDirectory } from './vcRedist'
import { WIDGET_PREVIEW_ARGUMENT, WIDGET_PROVIDER_ARGUMENT, widgetBundleName } from './widgets'
import { restorePackages, tarExecutable, WIDGETS_PACKAGE, WINDOWS_APP_SDK_PACKAGES } from './windowsAppSdk'

export type PackageFormat = 'zip' | 'msix' | 'folder'

export const PACKAGE_FORMATS: readonly PackageFormat[] = ['zip', 'msix', 'folder']

export function parsePackageFormat(value: string | undefined): PackageFormat {
  if (value === undefined) return 'zip'
  if ((PACKAGE_FORMATS as readonly string[]).includes(value)) return value as PackageFormat
  throw new Error(`Unknown --format "${value}". Expected one of: ${PACKAGE_FORMATS.join(', ')}.`)
}

/**
 * The Windows App SDK packages whose `runtimes-framework` folder is the runtime itself: the same files the Windows App
 * Runtime framework package installs, which a self-contained app carries next to its executable.
 */
export const RUNTIME_PACKAGES = ['Microsoft.WindowsAppSDK.Foundation', 'Microsoft.WindowsAppSDK.InteractiveExperiences', 'Microsoft.WindowsAppSDK.WinUI'] as const

/**
 * Runtime files a self-contained app leaves out: the installer the deployment API runs, and the proxy for push
 * notifications, which only the installed runtime supports.
 */
export const EXCLUDED_RUNTIME_FILES: ReadonlySet<string> = new Set(['deploymentagent.exe', 'pushnotificationslongrunningtask.proxystub.dll'])

/**
 * The C++ runtime DLLs a redist folder must have: those the executable and the Windows App Runtime import. `package`
 * ships every DLL of the folder (with `vccorlib140.dll` and `vcruntime140_threads.dll`, say), so that whichever of them
 * the app loads comes from its own folder.
 */
export const CRT_FILES = ['msvcp140.dll', 'msvcp140_1.dll', 'msvcp140_2.dll', 'msvcp140_atomic_wait.dll', 'msvcp140_codecvt_ids.dll', 'vcruntime140.dll', 'vcruntime140_1.dll', 'concrt140.dll']

/**
 * The `CRT_FILES` an `arch` app needs. ARM64 code has no use for `vcruntime140_1.dll` (x64's exception handling): the
 * ARM64 redist's copy is ARM64EC, for x64 code in an ARM64X process, and an ARM64 process cannot load it.
 */
export function crtFilesFor(arch: WindowsArch = 'x64'): string[] {
  return arch === 'arm64' ? CRT_FILES.filter((file) => file !== 'vcruntime140_1.dll') : [...CRT_FILES]
}

/** The `CRT_FILES` a C++ runtime folder lacks, given its entries (names compared as Windows does, case aside). */
export function missingCrtFiles(entries: Iterable<string>, arch: WindowsArch = 'x64'): string[] {
  const present = new Set([...entries].map((entry) => entry.toLowerCase()))
  return crtFilesFor(arch).filter((file) => !present.has(file))
}

/** The DLLs of a C++ runtime redist folder, given its entries: what `package` ships, sorted. */
export function crtDlls(entries: Iterable<string>): string[] {
  return [...entries].filter((entry) => /\.dll$/i.test(entry)).sort()
}

export interface ActivatableClass {
  id: string
  threadingModel: string
}

/** One `windows.activatableClass.inProcessServer` extension: a DLL and the WinRT classes it activates. */
export interface InProcessServer {
  path: string
  classes: ActivatableClass[]
}

function attribute(element: string, name: string): string | undefined {
  return new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`).exec(element)?.[1]
}

/** The in-process servers a `package.appxfragment` registers. */
export function parseFragment(xml: string): InProcessServer[] {
  const source = xml.replace(/<!--[\s\S]*?-->/g, '')
  const servers: InProcessServer[] = []
  for (const extension of source.matchAll(/<Extension\b([^>]*)>([\s\S]*?)<\/Extension>/g)) {
    if (attribute(extension[1] ?? '', 'Category') !== 'windows.activatableClass.inProcessServer') continue
    const body = extension[2] ?? ''
    const path = /<Path>\s*([^<]+?)\s*<\/Path>/.exec(body)?.[1]
    if (path === undefined) throw new Error('An inProcessServer extension in the Windows App SDK fragment has no <Path>.')
    const classes: ActivatableClass[] = []
    for (const element of body.matchAll(/<ActivatableClass\b[^>]*>/g)) {
      const id = attribute(element[0], 'ActivatableClassId')
      if (id === undefined) continue
      classes.push({ id: id, threadingModel: attribute(element[0], 'ThreadingModel') ?? 'both' })
    }
    servers.push({ path: path, classes: classes })
  }
  return servers
}

/** The servers whose DLL is in the layout (matched without case, as Windows does). */
export function presentServers(servers: readonly InProcessServer[], files: Iterable<string>): InProcessServer[] {
  const present = new Set([...files].map((file) => file.toLowerCase()))
  return servers.filter((server) => present.has(server.path.toLowerCase()))
}

function escapeXml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
}

/**
 * The executable manifest's registration-free WinRT entries: a `<file>` per DLL with its `<activatableClass>`es, which
 * Windows reads when an unpackaged process activates a class (how a self-contained Windows App SDK app finds WinUI).
 */
export function regFreeWinRTEntries(servers: readonly InProcessServer[]): string {
  return servers
    .map((server) => {
      const classes = server.classes
        .map((item) => `    <activatableClass name="${escapeXml(item.id)}" threadingModel="${escapeXml(item.threadingModel)}" xmlns="urn:schemas-microsoft-com:winrt.v1" />`)
        .join('\n')
      return `  <file name="${escapeXml(server.path)}">\n${classes}\n  </file>`
    })
    .join('\n')
}

/** The executable's manifest with the registration-free WinRT entries added before `</assembly>`. */
export function withRegFreeWinRT(manifest: string, servers: readonly InProcessServer[]): string {
  if (manifest.includes('urn:schemas-microsoft-com:winrt.v1')) {
    throw new Error('The executable manifest already has activatable classes. Rebuild it before packaging.')
  }
  const end = manifest.lastIndexOf('</assembly>')
  if (end === -1) throw new Error('The executable manifest has no </assembly> element.')
  return `${manifest.slice(0, end)}${regFreeWinRTEntries(servers)}\n${manifest.slice(end)}`
}

export const MSIX_LOGOS = { store: 'StoreLogo.png', square44: 'Square44x44Logo.png', square150: 'Square150x150Logo.png' } as const

const EXTENSION_NAMESPACES = {
  desktop: 'http://schemas.microsoft.com/appx/manifest/desktop/windows10',
  uap3: 'http://schemas.microsoft.com/appx/manifest/uap/windows10/3',
  com: 'http://schemas.microsoft.com/appx/manifest/com/windows10',
} as const

/** The newest Windows release the generated package manifest says it was tested on. */
export const MAX_VERSION_TESTED = '10.0.26100.0'

/** The `windows.activatableClass.proxyStub` extensions of a `package.appxfragment`, as they are written there. */
export function parseProxyStubs(xml: string): string[] {
  const source = xml.replace(/<!--[\s\S]*?-->/g, '')
  return [...source.matchAll(/<Extension\b([^>]*)>[\s\S]*?<\/Extension>/g)]
    .filter((extension) => attribute(extension[1] ?? '', 'Category') === 'windows.activatableClass.proxyStub')
    .map((extension) => extension[0])
}

/** What an app's MSIX needs for its widgets to show on the Widgets Board. */
export interface PackagedWidgets {
  declarations: readonly WidgetDeclaration[]
  /** From `parseProxyStubs`: how the Widgets Board, another process, calls the app's provider. */
  proxyStubs: readonly string[]
  /** The kinds with a `widgetPicture` for each theme among the assets. The others show the app's logo when adding them. */
  pictured: ReadonlySet<string>
}

type WidgetTheme = 'light' | 'dark'

function widgetPicture(kind: string, theme: WidgetTheme): string {
  return `Widget-${kind}-${theme}.png`
}

/**
 * Has the app draw its widgets, and puts the picture Windows shows when adding each one into `assets`. Only this PC's own
 * architecture can run here, with the Windows App Runtime installed, so a failure costs the pictures and not the package.
 */
async function drawWidgetPictures(options: { executable: string; assets: string; arch: WindowsArch; widgets: readonly WidgetDeclaration[] }): Promise<ReadonlySet<string>> {
  if (options.widgets.length === 0) return new Set()
  const drawn = join(options.assets, '..', '..', 'widget-pictures')
  try {
    if (options.arch !== (await hostArch())) throw new Error(`this PC cannot run the ${options.arch} build`)
    await rm(drawn, { recursive: true, force: true })
    const app = Bun.spawn([options.executable, WIDGET_PREVIEW_ARGUMENT, drawn], { stdout: 'ignore', stderr: 'pipe', timeout: 30_000 })
    const [problem, code] = await Promise.all([new Response(app.stderr).text(), app.exited])
    if (code !== 0) throw new Error(problem.trim() === '' ? `the app exited with code ${code}` : problem.trim())
    for (const { kind, families } of options.widgets) {
      const family = families.includes('medium') ? 'medium' : families[0]
      for (const theme of ['light', 'dark'] as const) await cp(join(drawn, `${kind}-${family}-${theme}.png`), join(options.assets, widgetPicture(kind, theme)))
    }
    return new Set(options.widgets.map((widget) => widget.kind))
  } catch (error) {
    console.warn(`[nitro-ui-windows] The Widgets Board will show the app's logo as the widgets' preview: ${error instanceof Error ? error.message : String(error)}`)
    return new Set()
  } finally {
    await rm(drawn, { recursive: true, force: true })
  }
}

function widgetDefinition(declaration: WidgetDeclaration, pictured: boolean): string {
  const name = escapeXml(declaration.displayName)
  const sizes = declaration.families.map((family) => `                      <Capability><Size Name="${family}" /></Capability>`).join('\n')
  const screenshots = (file: string) => `                      <Screenshots>
                        <Screenshot Path="Assets\\${escapeXml(file)}" DisplayAltText="${name}" />
                      </Screenshots>`
  const theme = (element: string, value: WidgetTheme) => (pictured ? `                      <${element}>
${screenshots(widgetPicture(declaration.kind, value))}
                      </${element}>` : `                      <${element} />`)
  return `                  <Definition Id="${escapeXml(declaration.kind)}" DisplayName="${name}" Description="${escapeXml(declaration.description)}">
                    <Capabilities>
${sizes}
                    </Capabilities>
                    <ThemeResources>
                      <Icons>
                        <Icon Path="Assets\\${MSIX_LOGOS.square44}" />
                      </Icons>
${screenshots(pictured ? widgetPicture(declaration.kind, 'light') : MSIX_LOGOS.square150)}
${theme('DarkMode', 'dark')}
${theme('LightMode', 'light')}
                    </ThemeResources>
                  </Definition>`
}

/** Registers the app as a widget provider: Windows starts the COM class when the Widgets Board needs a widget. */
function widgetExtension(displayName: string, classId: string, widgets: PackagedWidgets): string {
  return `        <uap3:Extension Category="windows.appExtension">
          <uap3:AppExtension Name="com.microsoft.windows.widgets" DisplayName="${displayName}" Id="NitroUIWidgets" PublicFolder="Assets">
            <uap3:Properties>
              <WidgetProvider>
                <ProviderIcons>
                  <Icon Path="Assets\\${MSIX_LOGOS.square44}" />
                </ProviderIcons>
                <Activation>
                  <CreateInstance ClassId="${classId}" />
                </Activation>
                <Definitions>
${widgets.declarations.map((widget) => widgetDefinition(widget, widgets.pictured.has(widget.kind))).join('\n')}
                </Definitions>
              </WidgetProvider>
            </uap3:Properties>
          </uap3:AppExtension>
        </uap3:Extension>`
}

function comServer(options: { executable: string; displayName: string; argument: string; classId: string }): string {
  return `            <com:ExeServer Executable="${options.executable}" DisplayName="${options.displayName}" Arguments="${options.argument}">
              <com:Class Id="${options.classId}" DisplayName="${options.displayName}" />
            </com:ExeServer>`
}

/** The MSIX `AppxManifest.xml`: a full-trust desktop app that carries the Windows App Runtime and registers its classes. */
export function appxManifest(options: {
  config: Pick<ResolvedWindowsConfig, 'appId' | 'publisher' | 'version' | 'displayName' | 'name' | 'minimumWindows' | 'scheme'>
  servers: readonly InProcessServer[]
  /** Only apps linked with nitro-ui-desktop opt into launch at login and notification activation. */
  desktop?: boolean
  /** Only for apps with widgets the Widgets Board can show. */
  widgets?: PackagedWidgets
  /** x64 when left out. */
  arch?: WindowsArch
}): string {
  const { config, desktop, widgets } = options
  const extensions = options.servers
    .map((server) => {
      const classes = server.classes
        .map((item) => `          <ActivatableClass ActivatableClassId="${escapeXml(item.id)}" ThreadingModel="${escapeXml(item.threadingModel)}" />`)
        .join('\n')
      return [
        '    <Extension Category="windows.activatableClass.inProcessServer">',
        '      <InProcessServer>',
        `        <Path>${escapeXml(server.path)}</Path>`,
        classes,
        '      </InProcessServer>',
        '    </Extension>',
      ].join('\n')
    })
    .join('\n')
  const displayName = escapeXml(config.displayName)
  const executable = `${escapeXml(config.name)}.exe`
  const appExtensions: string[] = []
  const comServers: string[] = []
  const namespaces: (keyof typeof EXTENSION_NAMESPACES)[] = []
  if (config.scheme !== undefined) {
    // Windows compares schemes without case, and takes only lowercase names here.
    appExtensions.push(`        <uap:Extension Category="windows.protocol">
          <uap:Protocol Name="${escapeXml(config.scheme.toLowerCase())}" />
        </uap:Extension>`)
  }
  if (desktop) {
    const activator = comClassId('NitroDesktop.Toast', config.appId, config.publisher)
    namespaces.push('desktop')
    appExtensions.push(`        <desktop:Extension Category="windows.startupTask" Executable="${executable}" EntryPoint="Windows.FullTrustApplication">
          <desktop:StartupTask TaskId="NitroDesktopStartup" Enabled="false" DisplayName="${displayName}" />
        </desktop:Extension>
        <desktop:Extension Category="windows.toastNotificationActivation">
          <desktop:ToastNotificationActivation ToastActivatorCLSID="${activator}" />
        </desktop:Extension>`)
    comServers.push(comServer({ executable: executable, displayName: displayName, argument: '----AppNotificationActivated:', classId: activator }))
  }
  if (widgets !== undefined) {
    const provider = comClassId('NitroUI.Widgets', config.appId, config.publisher)
    namespaces.push('uap3')
    appExtensions.push(widgetExtension(displayName, provider, widgets))
    comServers.push(comServer({ executable: executable, displayName: displayName, argument: WIDGET_PROVIDER_ARGUMENT, classId: provider }))
  }
  if (comServers.length > 0) {
    namespaces.push('com')
    appExtensions.push(`        <com:Extension Category="windows.comServer">
          <com:ComServer>
${comServers.join('\n')}
          </com:ComServer>
        </com:Extension>`)
  }
  const applicationExtensions = appExtensions.length === 0 ? '' : `\n      <Extensions>\n${appExtensions.join('\n')}\n      </Extensions>`
  const packageExtensions = [...(widgets?.proxyStubs.map((stub) => `    ${stub}`) ?? []), extensions].join('\n')
  return `<?xml version="1.0" encoding="utf-8"?>
<Package
  xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
  xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
  xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
  ${namespaces.map((name) => `xmlns:${name}="${EXTENSION_NAMESPACES[name]}"\n  `).join('')}IgnorableNamespaces="${['uap', 'rescap', ...namespaces].join(' ')}">
  <Identity Name="${escapeXml(config.appId)}" Publisher="${escapeXml(config.publisher)}" Version="${escapeXml(config.version)}" ProcessorArchitecture="${options.arch ?? 'x64'}" />
  <Properties>
    <DisplayName>${displayName}</DisplayName>
    <PublisherDisplayName>${escapeXml(publisherDisplayName(config.publisher))}</PublisherDisplayName>
    <Logo>Assets\\${MSIX_LOGOS.store}</Logo>
  </Properties>
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="${escapeXml(config.minimumWindows)}" MaxVersionTested="${MAX_VERSION_TESTED}" />
  </Dependencies>
  <Resources>
    <Resource Language="en-us" />
  </Resources>
  <Applications>
    <Application Id="App" Executable="${escapeXml(config.name)}.exe" EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements DisplayName="${displayName}" Description="${displayName}" BackgroundColor="transparent" Square150x150Logo="Assets\\${MSIX_LOGOS.square150}" Square44x44Logo="Assets\\${MSIX_LOGOS.square44}" />${applicationExtensions}
    </Application>
  </Applications>
  <Capabilities>
    <rescap:Capability Name="runFullTrust" />
  </Capabilities>
  <Extensions>
${packageExtensions}
  </Extensions>
</Package>
`
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(data: Uint8Array): number {
  let c = 0xffffffff
  for (const byte of data) c = (CRC_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const header = Buffer.alloc(8)
  header.writeUInt32BE(data.length, 0)
  header.write(type, 4, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([header.subarray(4), data])), 0)
  return Buffer.concat([header, data, crc])
}

/** A square placeholder logo: a rounded tile in `rgb` on a transparent background, as a PNG. */
export function placeholderLogo(size: number, rgb: readonly [number, number, number] = [0x4f, 0x46, 0xe5]): Buffer {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  const radius = size * 0.2
  const inset = size * 0.08
  const rows = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y++) {
    const row = y * (size * 4 + 1)
    for (let x = 0; x < size; x++) {
      // Distance outside the rounded rectangle, for a one-pixel antialiased edge.
      const dx = Math.max(inset + radius - (x + 0.5), x + 0.5 - (size - inset - radius), 0)
      const dy = Math.max(inset + radius - (y + 0.5), y + 0.5 - (size - inset - radius), 0)
      const alpha = Math.min(Math.max(radius - Math.hypot(dx, dy) + 0.5, 0), 1)
      const offset = row + 1 + x * 4
      rows[offset] = rgb[0]
      rows[offset + 1] = rgb[1]
      rows[offset + 2] = rgb[2]
      rows[offset + 3] = Math.round(alpha * 255)
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(rows)),
    pngChunk('IEND', new Uint8Array()),
  ])
}

/** `<Name>-<version>-<x64|arm64>`: the folder, zip and MSIX base name under `windows/dist/`. */
export function packageBaseName(config: Pick<ResolvedWindowsConfig, 'name' | 'version'>, arch: WindowsArch = 'x64'): string {
  return `${config.name}-${config.version}-${arch}`
}

/**
 * The executables and DLLs under `layout` (relative paths) that a process of `arch` cannot load, each with the machine
 * it is for: a self-contained layout must hold one architecture only, or Windows refuses to load the odd one out.
 * ARM64X files count as ARM64 (see isArm64X).
 */
export async function foreignBinaries(layout: string, arch: WindowsArch): Promise<{ file: string; machine: string }[]> {
  const foreign: { file: string; machine: string }[] = []
  for (const file of (await listFiles(layout)).sort()) {
    if (/\.(exe|dll)$/i.test(file) === false) continue
    const bytes = new Uint8Array(await readFile(join(layout, file)))
    if (peLoadsAs(bytes, arch)) continue
    const machine = peMachine(bytes)
    const name = machine === undefined ? 'not a PE file' : (PE_MACHINES[machine] ?? `0x${machine.toString(16)}`)
    foreign.push({ file: file, machine: isArm64X(bytes) ? `${name}, ARM64X` : name })
  }
  return foreign
}

export function distDirectory(root: string): string {
  return join(root, 'windows', 'dist')
}

/** The makepri default qualifiers (`makepri createconfig /dq en-US`), which each index needs. */
const PRI_DEFAULT_QUALIFIERS = [
  ['Language', 'en-US'],
  ['Contrast', 'standard'],
  ['Scale', '100'],
  ['HomeRegion', '001'],
  ['TargetSize', '256'],
  ['LayoutDirection', 'LTR'],
  ['Theme', 'dark'],
  ['AlternateForm', ''],
  ['DXFeatureLevel', 'DX9'],
  ['Configuration', ''],
  ['DeviceFamily', 'Universal'],
  ['Custom', ''],
] as const

/**
 * The makepri configuration that merges the runtime's PRI files into the app's `resources.pri`, one index per file, as
 * the Windows App SDK's MSBuild targets do for a self-contained app. Without it, WinUI finds none of its control themes
 * (`ms-appx:///Microsoft.UI.Xaml/Themes/...`), which the installed runtime's framework package otherwise provides.
 */
export function priConfig(priFiles: readonly string[]): string {
  const defaults = PRI_DEFAULT_QUALIFIERS.map(([name, value]) => `<qualifier name="${name}" value="${value}"/>`).join('')
  const indexes = priFiles.map(
    (file) => `  <index root="\\" startIndexAt="${escapeXml(file)}">\n    <default>${defaults}</default>\n    <indexer-config type="PRI"/>\n  </index>`,
  )
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<resources targetOsVersion="10.0.0" majorVersion="1">\n${indexes.join('\n')}\n</resources>\n`
}

/** Copies the allowlisted build output into `layout`. */
async function copyBuildOutput(output: string, layout: string, config: Pick<ResolvedWindowsConfig, 'name'>): Promise<void> {
  const allowlist = buildOutputAllowlist(config)
  for (const file of allowlist.required) {
    const source = join(output, file)
    if ((await fileExists(source)) === false) throw new Error(`The Release build has no ${file} (${displayPath(source)}). Run \`nitro-ui-windows package\` without --skip-build.`)
    await cp(source, join(layout, file))
  }
  for (const file of allowlist.optional) {
    const source = join(output, file)
    if (await fileExists(source)) await cp(source, join(layout, file))
  }
  for (const directory of allowlist.directories) {
    const source = join(output, directory)
    if (await directoryExists(source)) await cp(source, join(layout, directory), { recursive: true })
  }
}

/** Licence and notice files at the top of a NuGet package (`license.txt`, `LICENSE`, `NOTICE.txt`, ...). */
export function isLicenseFile(name: string): boolean {
  return /^(license|licence|notice)(\.(txt|md))?$/i.test(name)
}

/** What `licenses\Microsoft.VCRuntime.txt` says about the C++ runtime DLLs next to the app. */
export function vcRuntimeNote(crtFolder: string, files: readonly string[]): string {
  return [
    'Microsoft Visual C++ runtime',
    '',
    `These files are the Microsoft Visual C++ runtime, copied unmodified from Visual Studio's ${crtFolder} redistributable folder:`,
    '',
    ...files.map((file) => `  ${file}`),
    '',
    'They are Distributable Code under the Microsoft Visual Studio licence terms, which let holders of a valid Visual Studio',
    'licence redistribute them unmodified with their applications. See https://aka.ms/vs/redist and the Visual Studio licence.',
    '',
  ].join('\r\n')
}

/**
 * Copies the licence and notice files of what `addRuntime` put in the layout into `licenses\`: each Windows App SDK
 * package's licence and notices (WinUI's NOTICE.txt included), WebView2's licence and notice when its DLL ships, and a
 * note on the C++ runtime. Names are `<package>.<file>`.
 */
async function addLicenses(layout: string, runtimePackages: readonly string[], packages: ReadonlyMap<string, string>, crt: { folder: string; files: readonly string[] }): Promise<string[]> {
  const licenses = join(layout, 'licenses')
  await mkdir(licenses, { recursive: true })
  const written: string[] = []
  const sources: string[] = [...runtimePackages]
  if (await fileExists(join(layout, 'Microsoft.Web.WebView2.Core.dll'))) sources.push('Microsoft.Web.WebView2')
  for (const id of sources) {
    const directory = packages.get(id)
    if (directory === undefined) throw new Error(`Internal error: ${id} was not restored.`)
    const files = (await readdir(directory)).filter(isLicenseFile)
    if (files.length === 0) throw new Error(`${id} has no licence file in ${displayPath(directory)}, so it cannot be redistributed with its terms.`)
    for (const file of files) {
      const name = `${id}.${file}`
      await cp(join(directory, file), join(licenses, name))
      written.push(name)
    }
  }
  if (crt.files.length > 0) {
    await writeFile(join(licenses, 'Microsoft.VCRuntime.txt'), vcRuntimeNote(crt.folder, crt.files))
    written.push('Microsoft.VCRuntime.txt')
  }
  return written
}

export interface PackageOptions {
  root: string
  format: PackageFormat
  skipBuild: boolean
  signing?: Signing
  timestampUrl?: string
  /** The PC's own architecture when left out. */
  arch?: WindowsArch
  jobs?: number
  /** Replaces the app's `.env` files. */
  envFile?: string
  verbose?: boolean
}

export interface PackageResult {
  /** The self-contained folder (every format lays it out, or the MSIX's layout). */
  layout: string
  /** The .zip or .msix, when the format makes one. */
  artifact?: string
  /** The exported public certificate when --test-cert signed it. */
  testCertificate?: { cerPath: string; thumbprint: string }
}

async function listFiles(directory: string, base = directory): Promise<string[]> {
  const files: string[] = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) files.push(...(await listFiles(path, base)))
    else files.push(relative(base, path))
  }
  return files
}

async function directorySize(directory: string): Promise<number> {
  let total = 0
  for (const file of await listFiles(directory)) total += (await stat(join(directory, file))).size
  return total
}

function megabytes(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

interface PackagingTools {
  binDirectory: string
  /** The newest `Microsoft.VC*.CRT` folder of Visual Studio's redist (VC143 for 2022, VC145 for 2026). */
  crtDirectory: string
  /** Its DLLs, all shipped. */
  crtFiles: string[]
  tool(name: (typeof PACKAGING_TOOLS)[number]): string
}

async function filterAsync<T>(items: readonly T[], keep: (item: T) => Promise<boolean>): Promise<T[]> {
  const kept: T[] = []
  for (const item of items) if (await keep(item)) kept.push(item)
  return kept
}

/** The Windows SDK tools and the C++ runtime for `arch` `package` needs, checked before it builds (which takes minutes). */
async function packagingTools(root: string, arch: WindowsArch): Promise<PackagingTools> {
  const dev = await developerEnvironment(devEnvironmentCachePath(join(root, STAGE_DIRECTORY), arch), arch, await hostArch())
  const kitsRoot = await windowsKitsRoot()
  const sdkVersion = (await installedWindowsSdks(kitsRoot, arch))[0]
  if (sdkVersion === undefined) throw new Error('No complete Windows SDK is installed. Run `nitro-ui-windows doctor`.')
  const binDirectory = win32.join(kitsRoot, 'bin', sdkVersion, 'x64')
  const missing: string[] = []
  for (const tool of PACKAGING_TOOLS) if ((await fileExists(win32.join(binDirectory, tool))) === false) missing.push(tool)
  if (missing.length > 0) {
    throw new Error(`${missing.join(', ')} not found in ${binDirectory}. Install the Windows SDK with "Windows SDK Signing Tools for Desktop Apps" and "Windows App Certification Kit", then run \`nitro-ui-windows doctor\`.`)
  }
  const redist = dev.environment.VCToolsRedistDir
  if (redist === undefined) throw new Error('The Visual Studio developer environment has no VCToolsRedistDir, so the C++ runtime DLLs cannot be found. Run `nitro-ui-windows doctor`.')
  const crt = await crtDirectory(redist, arch)
  if (crt === undefined) throw new Error(`Visual Studio's C++ runtime redistributable is missing: no Microsoft.VC*.CRT folder in ${win32.join(redist, libraryFolder(arch))}. Run \`nitro-ui-windows doctor\`.`)
  // The app ships every one: one left out would be loaded from wherever Windows finds it, or not at all.
  const crtEntries = await readdir(crt)
  const missingCrt = missingCrtFiles(crtEntries, arch)
  if (missingCrt.length > 0) throw new Error(`${missingCrt.join(', ')} not found in ${crt}, Visual Studio's C++ runtime redistributable. Repair "${vsCppComponentName(arch)}" in the Visual Studio Installer.`)
  return {
    binDirectory: binDirectory,
    crtDirectory: crt,
    // Only those an `arch` process loads: the ARM64 redist also has an ARM64EC vcruntime140_1.dll (see crtFilesFor).
    crtFiles: await filterAsync(crtDlls(crtEntries), async (file) => peLoadsAs(new Uint8Array(await readFile(join(crt, file))), arch)),
    tool: (name) => win32.join(binDirectory, name),
  }
}

/**
 * Copies the Windows App Runtime and the C++ runtime next to the executable in `layout`, merges the runtime's
 * resources into `resources.pri` under `indexName`, and writes the licences of what it copied into `licenses\`.
 * Returns the runtime's classes.
 */
async function addRuntime(layout: string, tools: PackagingTools, options: { indexName: string; root: string; arch: WindowsArch; widgets: boolean; verbose?: boolean }): Promise<{ servers: InProcessServer[]; proxyStubs: string[] }> {
  const packages = await restorePackages(options.widgets ? [...WINDOWS_APP_SDK_PACKAGES, WIDGETS_PACKAGE] : WINDOWS_APP_SDK_PACKAGES)
  const proxyStubs: string[] = []
  const runtimePackages: string[] = options.widgets ? [...RUNTIME_PACKAGES, WIDGETS_PACKAGE.id] : [...RUNTIME_PACKAGES]
  const servers: InProcessServer[] = []
  const priFiles: string[] = []
  for (const id of runtimePackages) {
    const directory = packages.get(id)
    if (directory === undefined) throw new Error(`Internal error: ${id} was not restored.`)
    const framework = join(directory, 'runtimes-framework')
    const native = join(framework, runtimeIdentifier(options.arch), 'native')
    await cp(native, layout, {
      recursive: true,
      filter: (source) => EXCLUDED_RUNTIME_FILES.has(basename(source).toLowerCase()) === false,
    })
    priFiles.push(...(await readdir(native)).filter((file) => file.toLowerCase().endsWith('.pri')))
    const fragment = await readFile(join(framework, 'package.appxfragment'), 'utf8')
    servers.push(...parseFragment(fragment))
    if (id === WIDGETS_PACKAGE.id) {
      proxyStubs.push(...parseProxyStubs(fragment))
      // The Widgets Board calls the provider through this metadata. Without it, adding a widget fails.
      const metadata = 'Microsoft.Windows.Widgets.winmd'
      await cp(join(directory, 'metadata', metadata), join(layout, metadata))
    }
  }
  if ((await fileExists(join(layout, 'resources.pri'))) === true) {
    throw new Error('The build output already has a resources.pri, which packaging would replace.')
  }
  const configPath = join(layout, '..', `${basename(layout)}.priconfig.xml`)
  try {
    await writeFile(configPath, priConfig(priFiles))
    await runQuiet([tools.tool('makepri.exe'), 'new', '/pr', layout, '/cf', configPath, '/in', options.indexName, '/of', join(layout, 'resources.pri'), '/o'], {
      cwd: options.root,
      verbose: options.verbose,
      filter: () => '',
    })
  } finally {
    await rm(configPath, { force: true })
  }
  for (const file of priFiles) await rm(join(layout, file), { force: true })
  // WinUI's WebView2 control: the projection DLL the runtime framework package carries from the WebView2 SDK.
  const webView2 = packages.get('Microsoft.Web.WebView2')
  if (webView2 !== undefined) {
    const core = join(webView2, 'runtimes', runtimeIdentifier(options.arch), 'native_uap', 'Microsoft.Web.WebView2.Core.dll')
    if (await fileExists(core)) await cp(core, join(layout, 'Microsoft.Web.WebView2.Core.dll'))
  }
  // packagingTools has checked that the redist holds all of crtFilesFor(arch), and kept only the DLLs an `arch` process loads.
  for (const file of tools.crtFiles) await cp(join(tools.crtDirectory, file), join(layout, file))
  await addLicenses(layout, runtimePackages, packages, { folder: basename(tools.crtDirectory), files: tools.crtFiles })
  return { servers: presentServers(servers, await readdir(layout)), proxyStubs: proxyStubs }
}

async function sign(file: string, thumbprint: string, tools: PackagingTools, options: { timestampUrl?: string; verbose?: boolean; root: string }): Promise<void> {
  const command = signCommand({ signtool: tools.tool('signtool.exe'), file: file, thumbprint: thumbprint, timestampUrl: options.timestampUrl })
  const result = await runCapture(command, { cwd: options.root })
  if (options.verbose === true) console.log(`$ ${command.join(' ')}\n${result.stdout}${result.stderr}`)
  if (result.exitCode !== 0) {
    const output = `${result.stdout}\n${result.stderr}`.trim()
    const hint = /0x8007000B|publisher/i.test(output)
      ? '\nThe certificate subject must equal "publisher" in windows/config.json to sign an MSIX.'
      : ''
    throw new Error(`signtool could not sign ${displayPath(file)}:\n${output}${hint}`)
  }
}

/** What a build linked and bundled, from its record. */
const recordedFeaturesSchema = z.object({ desktop: z.boolean(), widgets: z.array(widgetDeclarationSchema) })

/**
 * The Release executable `--skip-build` packages, refused unless `build` recorded its output (the executable, main.hbc,
 * the assets) with this CLI, this Windows App SDK and this config, and none of it has changed since.
 */
async function builtExecutable(root: string, config: ResolvedWindowsConfig, arch: WindowsArch): Promise<BuildResult> {
  const executable = executablePath(root, config, 'Release', arch)
  if ((await fileExists(executable)) === false) {
    throw new Error(`No ${arch} Release build at ${displayPath(executable)}. Run \`nitro-ui-windows package\` without --skip-build.`)
  }
  const recorded = await readFile(outputStampPath(root, 'Release', arch), 'utf8').then(
    (text) => {
      try {
        return JSON.parse(text) as unknown
      } catch {
        return undefined
      }
    },
    (error: unknown) => {
      if (isMissingFile(error)) return undefined
      throw error
    },
  )
  const current = outputStamp({ cliVersion: await cliVersion(), config: config, files: await outputHashes(join(executable, '..'), config) })
  const problem = outputStampProblem(recorded, current, displayPath(executable))
  if (problem !== undefined) throw new Error(problem)
  const features = recordedFeaturesSchema.parse(recorded)
  return { executablePath: executable, desktop: features.desktop, widgets: features.widgets, config: config, configuration: 'Release', arch: arch }
}

/**
 * Lays out a Release build with the Windows App Runtime next to it, so it runs on a PC without the runtime installed,
 * and makes a zip, an MSIX, or only the folder from it, signed when a certificate is given.
 */
export async function packageWindows(options: PackageOptions): Promise<PackageResult> {
  if (process.platform !== 'win32') throw new Error('nitro-ui-windows package runs on Windows.')
  const { root } = options
  // Everything that can fail without building is checked first: the build takes minutes.
  if (options.timestampUrl !== undefined && options.signing === undefined) {
    throw new Error('--timestamp-url goes with --cert, --cert-thumbprint or --test-cert.')
  }
  if (options.signing?.kind === 'pfx' && (await fileExists(options.signing.path)) === false) {
    throw new Error(`Certificate not found: ${options.signing.path}`)
  }
  // Out of this process's environment before anything starts a child: only the .pfx import gets it.
  const password = takeCertPassword()
  // A run that signs holds the signing lock to the end (see signingLock.ts); one that does not, only to remove what an
  // earlier run left, and not at all while another run signs (that run removes those itself).
  const lock = await acquireSigningLock({
    wait: options.signing !== undefined,
    onWait: () => console.log('Another nitro-ui-windows package is signing under your user account: waiting for it to finish.'),
  })
  try {
    if (lock !== undefined) await removeLeftovers(root)
    if (options.signing === undefined) lock?.release()
    return await packageLocked(options, password)
  } finally {
    lock?.release()
  }
}

/**
 * Removes what an earlier run imported and could not remove (it was killed, say), first, so that it is not taken for a
 * certificate the user installed; but what a run still going uses.
 */
async function removeLeftovers(root: string): Promise<void> {
  const { removed, running } = await removeLeftoverImports(root)
  const names = [...new Set(removed.flatMap((entry) => [...entry.thumbprints, ...entry.intermediates]))]
  if (names.length > 0) {
    const them = names.length === 1 ? 'it' : 'them'
    console.log(`Removed ${names.join(', ')} from your user certificate stores: an earlier nitro-ui-windows package imported ${them} for signing and was stopped before it removed ${them}.`)
  }
  for (const entry of running) {
    const them = entry.thumbprints.length + entry.intermediates.length === 1 ? 'it' : 'them'
    console.log(`Left ${importedNames(entry)} in your user certificate stores: nitro-ui-windows package (process ${entry.pid}), still running, imported ${them} and removes ${them} when it is done.`)
  }
}

async function packageLocked(options: PackageOptions, password: string | undefined): Promise<PackageResult> {
  const { root } = options
  const msix = options.format === 'msix'
  const arch = options.arch ?? (await hostArch())
  const tools = await packagingTools(root, arch)
  let config = await readWindowsConfig(root)
  const dist = distDirectory(root)
  // The certificate is checked now, without importing anything: a .pfx is only read. It goes into the store just
  // before signing, after the build, and out again right after.
  const signing = options.signing
  const inspect = async (): Promise<Signer | undefined> => {
    if (signing === undefined) return undefined
    const found = await inspectSigner(signing, { publisher: config.publisher, cerPath: join(dist, `${packageBaseName(config, arch)}.cer`), cwd: root, password: password })
    if (msix && found.matchesPublisher === false) {
      throw new Error(
        `The certificate's subject (${found.subject}) is not the publisher in windows/config.json (${config.publisher}). ` +
        "An MSIX's publisher must be its signing certificate's subject: set \"publisher\" to the certificate's subject.",
      )
    }
    return found
  }
  if (signing !== undefined) await mkdir(dist, { recursive: true })
  let signer = await inspect()
  /** Signs `file`, with a .pfx in the store only meanwhile. Looked at again first: the store may have changed during the build. */
  const signFile = async (file: string): Promise<void> => {
    signer = await inspect()
    if (signer === undefined) return
    await withSigner(signer, root, (thumbprint) => sign(file, thumbprint, tools, { timestampUrl: options.timestampUrl, verbose: options.verbose, root: root }))
  }

  const built = options.skipBuild
    ? await builtExecutable(root, config, arch)
    : await buildWindows({ root: root, release: true, arch: arch, jobs: options.jobs, envFile: options.envFile, verbose: options.verbose })
  config = built.config
  const executable = built.executablePath

  const base = packageBaseName(config, arch)
  const layout = join(dist, msix ? `${base}-msix` : base)
  await rm(layout, { recursive: true, force: true })
  await mkdir(layout, { recursive: true })
  await copyBuildOutput(join(executable, '..'), layout, config)
  // The Widgets Board reads widgets from an installed package only.
  const widgets = msix ? built.widgets : []
  if (widgets.length === 0) await rm(join(layout, widgetBundleName(true)), { force: true })
  // An MSIX's resource map is named after the package; an unpackaged app's after the app.
  const { servers, proxyStubs } = await addRuntime(layout, tools, { indexName: msix ? config.appId : config.name, root: root, arch: arch, widgets: widgets.length > 0, verbose: options.verbose })
  // One architecture throughout: an x64 DLL in an ARM64 app (or the reverse) would fail only when something loads it.
  const foreign = await foreignBinaries(layout, arch)
  if (foreign.length > 0) {
    throw new Error(`The ${arch} layout ${displayPath(layout)} has binaries for another architecture: ${foreign.map((entry) => `${entry.file} (${entry.machine})`).join(', ')}.`)
  }
  const layoutExecutable = join(layout, `${config.name}.exe`)
  let artifact: string | undefined
  if (msix) {
    // The package manifest registers the runtime's classes, and package identity tells the host to load the runtime
    // from the package, so the executable stays as built.
    const assets = join(layout, 'Assets')
    await mkdir(assets, { recursive: true })
    const custom = join(root, 'windows', 'Assets')
    for (const [file, size] of [[MSIX_LOGOS.store, 50], [MSIX_LOGOS.square44, 44], [MSIX_LOGOS.square150, 150]] as const) {
      const override = join(custom, file)
      if (await fileExists(override)) await cp(override, join(assets, file))
      else await writeFile(join(assets, file), placeholderLogo(size))
    }
    const pictured = await drawWidgetPictures({ executable: executable, assets: assets, arch: arch, widgets: widgets })
    await writeFile(join(layout, 'AppxManifest.xml'), appxManifest({
      config: config,
      servers: servers,
      arch: arch,
      desktop: built.desktop,
      widgets: widgets.length === 0 ? undefined : { declarations: widgets, proxyStubs: proxyStubs, pictured: pictured },
    }))
    artifact = join(dist, `${base}.msix`)
    await rm(artifact, { force: true })
    await runQuiet([tools.tool('makeappx.exe'), 'pack', '/o', '/d', layout, '/p', artifact], { cwd: root, verbose: options.verbose, filter: () => '' })
    await signFile(artifact)
  } else {
    // Unpackaged: the executable's own manifest registers the runtime's classes (registration-free WinRT). It is
    // also what tells the host the runtime ships next to it (see runtimeSource in main.cpp).
    const manifestPath = join(layout, '..', `${basename(layout)}.exe.manifest.xml`)
    try {
      await runQuiet([tools.tool('mt.exe'), '-nologo', `-inputresource:${layoutExecutable};#1`, `-out:${manifestPath}`], { cwd: root, verbose: options.verbose })
      await writeFile(manifestPath, withRegFreeWinRT((await readFile(manifestPath, 'utf8')).replace(/^\uFEFF/, ''), servers))
      await runQuiet([tools.tool('mt.exe'), '-nologo', '-manifest', manifestPath, `-outputresource:${layoutExecutable};#1`], { cwd: root, verbose: options.verbose })
    } finally {
      await rm(manifestPath, { force: true })
    }
    await signFile(layoutExecutable)
    if (options.format === 'zip') {
      artifact = join(dist, `${base}.zip`)
      await rm(artifact, { force: true })
      // Windows' bsdtar writes zips (-a picks the format from the extension); the zip holds the one top-level folder.
      try {
        await runQuiet([tarExecutable(), '-a', '-cf', artifact, '-C', dist, base], { cwd: root, verbose: options.verbose })
      } catch (error) {
        if (error instanceof CommandFailedError) throw new Error(`Could not write ${displayPath(artifact)}.`)
        throw error
      }
    }
  }

  const lines = [`Packaged ${config.displayName} ${config.version} (${arch}, Windows App Runtime included):`]
  lines.push(`  ${msix ? 'MSIX layout' : 'Folder'}: ${displayPath(layout)} (${megabytes(await directorySize(layout))})`)
  if (artifact !== undefined) lines.push(`  ${msix ? 'MSIX' : 'Zip'}: ${displayPath(artifact)} (${megabytes((await stat(artifact)).size)})`)
  lines.push(`  Licences of the bundled runtime: ${displayPath(join(layout, 'licenses'))}`)
  if (signer === undefined) {
    lines.push(msix ? '  Not signed: Windows installs only a signed MSIX. Pass --cert, --cert-thumbprint or --test-cert.' : '  Not signed. Pass --cert or --cert-thumbprint to sign the executable.')
  } else {
    lines.push(`  Signed with ${signer.description}${options.timestampUrl === undefined ? ' (no timestamp: the signature expires with the certificate)' : ''}.`)
  }
  let testCert: PackageResult['testCertificate']
  if (signer?.cerPath !== undefined) {
    testCert = { cerPath: signer.cerPath, thumbprint: signer.thumbprint }
    lines.push(`  Test certificate ${testCert.thumbprint} (Cert:\\CurrentUser\\My), public part: ${displayPath(testCert.cerPath)}.`)
    lines.push(
      ...(msix
        ? [
          '  To install the MSIX on a test PC, trust the certificate there first, from an administrator PowerShell:',
          `    Import-Certificate -FilePath "${testCert.cerPath}" -CertStoreLocation Cert:\\LocalMachine\\TrustedPeople`,
        ]
        : ['  Only for trying the signing flow: no other PC trusts this signature.']),
      `  Remove it and its private key from this PC when done: Remove-Item Cert:\\CurrentUser\\My\\${testCert.thumbprint} -DeleteKey`,
    )
  }
  console.log(lines.join('\n'))
  return { layout: layout, artifact: artifact, testCertificate: testCert }
}
