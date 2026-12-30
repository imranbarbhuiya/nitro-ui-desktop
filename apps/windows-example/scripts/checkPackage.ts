// Checks that what `nitro-ui-windows package` makes runs on its own. The zip is unpacked into a temporary folder, as a
// user would, and that folder must hold the Windows App Runtime, the C++ runtime, the merged resources.pri and the
// runtime's licences, and nothing the app wrote at run time. Its executable must reach a first frame with the runtime
// from its own folder (NITRO_HOST runtime=self-contained: the host calls the bootstrapper, which finds an installed
// runtime, only for runtime=installed) and with no bootstrapper error; once it has, its modules are read, and the
// Windows App Runtime, WinUI and the C++ runtime (vcruntime140, vcruntime140_1, msvcp140) must all come from the
// unpacked folder, as must every other Visual C++ runtime DLL it loaded (by name: vcruntime*, msvcp*, vccorlib*,
// concrt*), with no DLL from an installed Windows App Runtime. When an MSIX was made too, its manifest must register the runtime's classes
// itself, with no dependency on the runtime's framework package.
//
// These checks hold whether or not the Windows App Runtime is installed on the PC (GitHub's Windows images have it):
// they show the app does not use an installed one, not how it fares on a PC without one.
//
// Usage: bun scripts/checkPackage.ts, with the output of `nitro-ui-windows package` (and of `package --format msix` for
// the MSIX checks) in windows/dist. It needs only Bun and this file with windows/config.json: CI runs it on a separate
// runner from the packages the Windows job built.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

const NAME = 'NitroUIExample'
// The C++ runtime DLLs `package` requires in Visual Studio's redist and ships (with the redist's other DLLs):
// CRT_FILES in nitro-ui-windows' src/packaging.ts (this script imports nothing, so that CI can run it without
// installing the workspace).
const ALL_CRT_FILES = ['msvcp140.dll', 'msvcp140_1.dll', 'msvcp140_2.dll', 'msvcp140_atomic_wait.dll', 'msvcp140_codecvt_ids.dll', 'vcruntime140.dll', 'vcruntime140_1.dll', 'concrt140.dll']
// Any Visual C++ runtime DLL, by name: vcruntime140*, msvcp140* (not Windows' own msvcp_win), vccorlib140, concrt140,
// and those of any later version.
const CRT_MODULE = /^(vcruntime|msvcp|vccorlib|concrt)\d[\w]*\.dll$/i
const app = join(import.meta.dir, '..')
const version = (JSON.parse(readFileSync(join(app, 'windows', 'config.json'), 'utf8')) as { version: string }).version
// `--arch arm64` checks the ARM64 package (made by `package --arch arm64`, or by default on an ARM64 PC).
// The PC's own architecture (an x64 Bun under emulation on ARM64 still reports ARM64 here), as `build` defaults to.
const hostArch = (process.env.PROCESSOR_ARCHITEW6432 ?? process.env.PROCESSOR_ARCHITECTURE ?? '').toUpperCase() === 'ARM64' ? 'arm64' : 'x64'
const archIndex = process.argv.indexOf('--arch')
const arch = archIndex === -1 ? hostArch : process.argv[archIndex + 1]
if (arch !== 'x64' && arch !== 'arm64') fail(`Unknown --arch "${arch}": expected x64 or arm64.`)
const base = `${NAME}-${version}-${arch}`
// crtFilesFor in packaging.ts: ARM64 code does not use vcruntime140_1.dll (x64's exception handling), and the ARM64
// package leaves it out.
const CRT_FILES = arch === 'arm64' ? ALL_CRT_FILES.filter((file) => file !== 'vcruntime140_1.dll') : ALL_CRT_FILES
const dist = join(app, 'windows', 'dist')
const zip = join(dist, `${base}.zip`)
const errors: string[] = []

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

/** A failure that ends the zip checks early, reported with the others once the unpacked folder is removed. */
class CheckFailed extends Error {}

function powershell(command: string): { stdout: string; stderr: string } {
  const result = Bun.spawnSync(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', command])
  return { stdout: result.stdout.toString(), stderr: result.stderr.toString() }
}

if (!existsSync(zip)) fail(`No ${base}.zip in ${dist}: run \`nitro-ui-windows package\` first.`)

// Windows' own tar (bsdtar) unpacks zips; Git's GNU tar, first on PATH in CI's bash, does not.
const unpacked = mkdtempSync(join(tmpdir(), 'nitro-package-check-'))
let log = ''
let modules: string[] = []
try {
  const tar = Bun.spawnSync([join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), '-xf', zip, '-C', unpacked])
  if (tar.exitCode !== 0) throw new CheckFailed(`Could not unpack ${zip}: ${tar.stderr.toString().trim()}`)
  const folder = join(unpacked, base)
  if (!existsSync(join(folder, `${NAME}.exe`))) throw new CheckFailed(`${base}.zip has no ${base}\\${NAME}.exe`)

  const files = new Set(readdirSync(folder).map((file) => file.toLowerCase()))
  const REQUIRED = [`${NAME}.exe`, 'main.hbc', 'resources.pri', 'Microsoft.WindowsAppRuntime.dll', 'Microsoft.UI.Xaml.dll', 'Microsoft.UI.Xaml.Controls.dll', 'Microsoft.UI.Windowing.dll', ...CRT_FILES]
  for (const file of REQUIRED) if (!files.has(file.toLowerCase())) errors.push(`${file} is missing from the zip`)
  // The runtime's own PRI files are merged into resources.pri; registered-fonts is what Fonts.registerFont wrote.
  for (const file of ['Microsoft.UI.Xaml.Controls.pri', 'registered-fonts', 'DeploymentAgent.exe']) {
    if (files.has(file.toLowerCase())) errors.push(`${file} must not ship in the zip`)
  }
  const licenses = new Set(existsSync(join(folder, 'licenses')) ? readdirSync(join(folder, 'licenses')).map((file) => file.toLowerCase()) : [])
  for (const file of ['Microsoft.WindowsAppSDK.Foundation.license.txt', 'Microsoft.WindowsAppSDK.WinUI.license.txt', 'Microsoft.WindowsAppSDK.WinUI.NOTICE.txt', 'Microsoft.Web.WebView2.LICENSE.txt', 'Microsoft.VCRuntime.txt']) {
    if (!licenses.has(file.toLowerCase())) errors.push(`licenses\\${file} is missing from the zip`)
  }

  // Launch it from the unpacked folder, read its modules once it shows a first frame, then close its window, as a user
  // would. Its test script only ends it if that close never comes (60 s), so the read cannot race the app's exit.
  const child = Bun.spawn([join(folder, `${NAME}.exe`)], {
    cwd: folder,
    env: { ...process.env, NITRO_TEST_SCRIPT: '60000 exit' },
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const timeout = setTimeout(() => child.kill(), 90_000)
  const stderr = new Response(child.stderr).text()
  let sawFirstFrame: () => void = () => {}
  const firstFrame = new Promise<void>((resolve) => (sawFirstFrame = resolve))
  const stdout = (async () => {
    const decoder = new TextDecoder()
    for await (const chunk of child.stdout) {
      log += decoder.decode(chunk, { stream: true })
      if (/^NITRO_FIRST_FRAME /m.test(log)) sawFirstFrame()
    }
  })()
  const exited = child.exited
  await Promise.race([firstFrame, exited])
  if (/^NITRO_FIRST_FRAME /m.test(log)) {
    const probe = powershell(`$app = Get-Process -Id ${child.pid}; $app.Modules | ForEach-Object { $_.FileName }; if (-not $app.CloseMainWindow()) { [Console]::Error.WriteLine('no main window to close') }`)
    modules = probe.stdout.split(/\r?\n/).filter((line) => line.trim() !== '')
    if (modules.length === 0) errors.push(`could not read the packaged app's modules: ${probe.stderr.trim()}`)
    else if (probe.stderr.trim() !== '') errors.push(`could not close the packaged app's window: ${probe.stderr.trim()}`)
  } else {
    errors.push('the packaged app showed no first frame')
  }
  const exitCode = await exited
  clearTimeout(timeout)
  await stdout
  log += await stderr

  if (exitCode !== 0) errors.push(`the packaged app exited with ${exitCode}`)
  if (!/^NITRO_HOST runtime=self-contained\r?$/m.test(log)) errors.push('the packaged app did not report NITRO_HOST runtime=self-contained')
  if (/NITRO_BOOTSTRAP_ERROR/.test(log)) errors.push('the packaged app reported a bootstrapper error')
  for (const module of modules.filter((module) => /\\(WindowsApps|SystemApps)\\(Microsoft\.WindowsAppRuntime|MicrosoftCorporationII\.WinAppRuntime)/i.test(module))) {
    errors.push(`the packaged app loaded ${module} from the installed runtime`)
  }
  if (modules.length > 0) {
    const loaded = new Set(modules.map((module) => module.toLowerCase()))
    for (const file of ['Microsoft.WindowsAppRuntime.dll', 'Microsoft.UI.Xaml.dll', 'vcruntime140.dll', ...(arch === 'arm64' ? [] : ['vcruntime140_1.dll']), 'msvcp140.dll']) {
      if (!loaded.has(join(folder, file).toLowerCase())) {
        const elsewhere = modules.find((module) => module.toLowerCase().endsWith(`\\${file.toLowerCase()}`))
        errors.push(`the packaged app did not load ${file} from its own folder${elsewhere === undefined ? '' : ` (it loaded ${elsewhere})`}`)
      }
    }
    // Every C++ runtime DLL it loads (which ones depends on what the app uses) must come from its folder too.
    for (const module of modules.filter((module) => CRT_MODULE.test(basename(module)))) {
      if (module.toLowerCase() !== join(folder, basename(module)).toLowerCase()) errors.push(`the packaged app loaded ${module}, not the copy in its own folder`)
    }
  }
} catch (error) {
  if (!(error instanceof CheckFailed)) throw error
  errors.push(error.message)
} finally {
  removeUnpacked()
}

/**
 * Removes the unpacked folder. Windows can hold the app's files a moment after it exits (an antivirus scan, the
 * loader), so this retries; a folder it cannot remove is reported, and never changes the check's result.
 */
function removeUnpacked(): void {
  for (let attempt = 0; ; attempt++) {
    try {
      rmSync(unpacked, { recursive: true, force: true })
      return
    } catch (error) {
      if (attempt === 6) {
        console.warn(`Could not remove ${unpacked}: ${error instanceof Error ? error.message : String(error)}`)
        return
      }
      Bun.sleepSync(100 * 2 ** attempt)
    }
  }
}

const manifest = join(dist, `${base}-msix`, 'AppxManifest.xml')
const hasMsix = existsSync(join(dist, `${base}.msix`))
if (hasMsix) {
  const xml = existsSync(manifest) ? readFileSync(manifest, 'utf8') : ''
  if (xml === '') errors.push(`${manifest} is missing`)
  else {
    if (!/<Path>Microsoft\.UI\.Xaml\.dll<\/Path>/i.test(xml)) errors.push('the MSIX manifest does not register the WinUI classes')
    if (/<PackageDependency\b/.test(xml)) errors.push('the MSIX manifest depends on a framework package')
    if (!xml.includes('<desktop:StartupTask TaskId="NitroDesktopStartup" Enabled="false"')) errors.push('the MSIX must declare the opt-in desktop startup task')
    const activator = /ToastActivatorCLSID="([^"]+)"/.exec(xml)?.[1]
    if (!activator || !xml.includes(`<com:Class Id="${activator}"`) || !xml.includes('Arguments="----AppNotificationActivated:"')) {
      errors.push('the MSIX must map the toast activator to its notification COM server')
    }
  }
}

if (errors.length > 0) {
  console.error(`Packaged app check failed:\n${errors.map((error) => `- ${error}`).join('\n')}\n\nIts output:\n${log}`)
  process.exit(1)
}
console.log(
  `Packaged app OK: ${base}.zip, unpacked, ran self-contained (${modules.length} modules; the Windows App Runtime, WinUI and the C++ runtime from its folder, ` +
  `none from an installed Windows App Runtime)${hasMsix ? '; its MSIX registers the runtime itself' : ''}.`,
)
