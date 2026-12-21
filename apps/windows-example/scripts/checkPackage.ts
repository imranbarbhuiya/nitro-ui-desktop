// Checks that what `nitro-ui-windows package` makes runs on its own. The zip is unpacked into a temporary folder, as a
// user would, and that folder must hold the Windows App Runtime, the C++ runtime, the merged resources.pri and the
// runtime's licences, and nothing the app wrote at run time. Its executable must reach a first frame with the runtime
// from its own folder (NITRO_HOST runtime=self-contained); once it has, its modules are read, and the Windows App
// Runtime, WinUI and the C++ runtime (vcruntime140, vcruntime140_1, msvcp140) must all come from the unpacked folder,
// with no DLL from an installed Windows App Runtime. When an MSIX was made too, its manifest must register the
// runtime's classes itself, with no dependency on the runtime's framework package.
//
// Usage: bun scripts/checkPackage.ts [--require-no-runtime], after `nitro-ui-windows package` (and `package --format
// msix` for the MSIX checks). --require-no-runtime first checks that no Windows App Runtime 2.x package is installed for
// this user, as on a clean PC (CI removes them first; see windowsAppRuntime2.ps1): only 2.x, the runtime this app is
// built for. A package Windows keeps (an installed app depends on it, or a process the removal could not stop has its
// files open) is reported, not failed, and the check says that the proof then rests on the app's own report and its
// modules; one left for no such reason fails it. Either way the app must load the runtime from its own folder.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const NAME = 'NitroUIExample'
const app = join(import.meta.dir, '..')
const version = (JSON.parse(readFileSync(join(app, 'windows', 'config.json'), 'utf8')) as { version: string }).version
const base = `${NAME}-${version}-x64`
const dist = join(app, 'windows', 'dist')
const zip = join(dist, `${base}.zip`)
const requireNoRuntime = process.argv.includes('--require-no-runtime')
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

const notes: string[] = []
if (requireNoRuntime) {
  const listed = Bun.spawnSync(['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(import.meta.dir, 'windowsAppRuntime2.ps1')])
  if (listed.exitCode !== 0) fail(`--require-no-runtime: could not list the Windows App Runtime 2.x packages: ${listed.stderr.toString().trim()}`)
  const left: string[] = []
  for (const line of listed.stdout.toString().split(/\r?\n/).filter((line) => line.trim() !== '')) {
    const [name = '', dependents = '', holders = ''] = line.split('|')
    // Windows keeps a framework that an installed app depends on, or whose files a process it could not stop holds.
    if (dependents !== '') notes.push(`${name} stays installed: ${dependents} depend${dependents.includes(',') ? '' : 's'} on it`)
    else if (holders !== '') notes.push(`${name} stays installed: in use by ${holders}`)
    else left.push(name)
  }
  if (left.length > 0) fail(`--require-no-runtime: the Windows App Runtime 2.x is installed for this user:\n${left.map((name) => `- ${name}`).join('\n')}`)
}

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
  const REQUIRED = [`${NAME}.exe`, 'main.hbc', 'resources.pri', 'Microsoft.WindowsAppRuntime.dll', 'Microsoft.UI.Xaml.dll', 'Microsoft.UI.Xaml.Controls.dll', 'Microsoft.UI.Windowing.dll', 'vcruntime140.dll', 'vcruntime140_1.dll', 'msvcp140.dll']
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
  for (const module of modules.filter((module) => /\\(WindowsApps|SystemApps)\\(Microsoft\.WindowsAppRuntime|MicrosoftCorporationII\.WinAppRuntime)/i.test(module))) {
    errors.push(`the packaged app loaded ${module} from the installed runtime`)
  }
  if (modules.length > 0) {
    const loaded = new Set(modules.map((module) => module.toLowerCase()))
    for (const file of ['Microsoft.WindowsAppRuntime.dll', 'Microsoft.UI.Xaml.dll', 'vcruntime140.dll', 'vcruntime140_1.dll', 'msvcp140.dll']) {
      if (!loaded.has(join(folder, file).toLowerCase())) {
        const elsewhere = modules.find((module) => module.toLowerCase().endsWith(`\\${file.toLowerCase()}`))
        errors.push(`the packaged app did not load ${file} from its own folder${elsewhere === undefined ? '' : ` (it loaded ${elsewhere})`}`)
      }
    }
  }
} catch (error) {
  if (!(error instanceof CheckFailed)) throw error
  errors.push(error.message)
} finally {
  rmSync(unpacked, { recursive: true, force: true })
}

const manifest = join(dist, `${base}-msix`, 'AppxManifest.xml')
if (existsSync(join(dist, `${base}.msix`))) {
  const xml = existsSync(manifest) ? readFileSync(manifest, 'utf8') : ''
  if (xml === '') errors.push(`${manifest} is missing`)
  else {
    if (!/<Path>Microsoft\.UI\.Xaml\.dll<\/Path>/i.test(xml)) errors.push('the MSIX manifest does not register the WinUI classes')
    if (/<PackageDependency\b/.test(xml)) errors.push('the MSIX manifest depends on a framework package')
  }
}

if (errors.length > 0) {
  console.error(`Packaged app check failed:\n${errors.map((error) => `- ${error}`).join('\n')}\n\nIts output:\n${log}`)
  process.exit(1)
}
for (const note of notes) console.log(`Note: ${note}.`)
if (notes.length > 0) {
  console.log(
    'Note: so this did not run on a PC without the Windows App Runtime 2.x. That the app is self-contained rests on what it did with the runtime ' +
      'installed: it reported NITRO_HOST runtime=self-contained and loaded the runtime, WinUI and the C++ runtime from its own folder, none from an installed runtime.',
  )
}
console.log(
  `Packaged app OK: ${base}.zip, unpacked, ran self-contained (${modules.length} modules; the Windows App Runtime, WinUI and the C++ runtime from its folder, ` +
  `none from an installed Windows App Runtime${requireNoRuntime ? `, and no 2.x runtime is installed${notes.length > 0 ? ' but what Windows keeps (see the notes above)' : ''}` : ''})${existsSync(manifest) ? '; its MSIX registers the runtime itself' : ''}.`,
)
