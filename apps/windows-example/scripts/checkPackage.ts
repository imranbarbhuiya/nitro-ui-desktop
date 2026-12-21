// Checks that what `nitro-ui-windows package` lays out runs on its own. The zip's folder must hold the Windows App
// Runtime, the C++ runtime and the merged resources.pri, and nothing the app wrote at run time. Its executable must
// reach a first frame with the runtime from its own folder (NITRO_HOST runtime=self-contained), loading no DLL from an
// installed Windows App Runtime. When an MSIX was made too, its manifest must register the runtime's classes itself,
// with no dependency on the runtime's framework package.
//
// Usage: bun scripts/checkPackage.ts, after `nitro-ui-windows package` (and `package --format msix` for the MSIX checks)
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const NAME = 'NitroUIExample'
const app = join(import.meta.dir, '..')
const version = (JSON.parse(readFileSync(join(app, 'windows', 'config.json'), 'utf8')) as { version: string }).version
const base = `${NAME}-${version}-x64`
const dist = join(app, 'windows', 'dist')
const folder = join(dist, base)
const errors: string[] = []

if (!existsSync(join(folder, `${NAME}.exe`))) {
  console.error(`No packaged app in ${folder}: run \`nitro-ui-windows package\` first.`)
  process.exit(1)
}

const files = new Set(readdirSync(folder).map((file) => file.toLowerCase()))
const REQUIRED = [`${NAME}.exe`, 'main.hbc', 'resources.pri', 'Microsoft.WindowsAppRuntime.dll', 'Microsoft.UI.Xaml.dll', 'Microsoft.UI.Xaml.Controls.dll', 'Microsoft.UI.Windowing.dll', 'vcruntime140.dll', 'msvcp140.dll']
for (const file of REQUIRED) if (!files.has(file.toLowerCase())) errors.push(`${file} is missing from ${folder}`)
// The runtime's own PRI files are merged into resources.pri; registered-fonts is what Fonts.registerFont wrote.
for (const file of ['Microsoft.UI.Xaml.Controls.pri', 'registered-fonts', 'DeploymentAgent.exe']) {
  if (files.has(file.toLowerCase())) errors.push(`${file} must not ship in ${folder}`)
}
if (!existsSync(join(dist, `${base}.zip`))) errors.push(`${base}.zip is missing from ${dist}`)

// Launch it, read its modules while it runs, and let its test script end it.
const child = Bun.spawn([join(folder, `${NAME}.exe`)], {
  cwd: folder,
  env: { ...process.env, NITRO_TEST_SCRIPT: '4000 exit' },
  stdin: 'ignore',
  stdout: 'pipe',
  stderr: 'pipe',
})
const timeout = setTimeout(() => child.kill(), 60_000)
const output = Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]).then(([out, err]) => out + err)
await Bun.sleep(2500)
const probe = Bun.spawnSync(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${child.pid}).Modules | ForEach-Object { $_.FileName }`])
const modules = probe.stdout.toString().split(/\r?\n/).filter((line) => line.trim() !== '')
const exitCode = await child.exited
clearTimeout(timeout)
const log = await output

if (exitCode !== 0) errors.push(`the packaged app exited with ${exitCode}`)
if (!/^NITRO_HOST runtime=self-contained\r?$/m.test(log)) errors.push('the packaged app did not report NITRO_HOST runtime=self-contained')
if (!/^NITRO_FIRST_FRAME /m.test(log)) errors.push('the packaged app showed no first frame')
if (modules.length === 0) errors.push(`could not read the packaged app's modules: ${probe.stderr.toString().trim()}`)
const installed = modules.filter((module) => /\\WindowsApps\\Microsoft\.WindowsAppRuntime/i.test(module))
for (const module of installed) errors.push(`the packaged app loaded ${module} from the installed runtime`)
if (modules.length > 0 && !modules.some((module) => module.toLowerCase() === join(folder, 'Microsoft.UI.Xaml.dll').toLowerCase())) {
  errors.push('the packaged app did not load Microsoft.UI.Xaml.dll from its own folder')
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
console.log(`Packaged app OK: ${base} ran self-contained (${modules.length} modules, none from an installed Windows App Runtime)${existsSync(manifest) ? ', and its MSIX registers the runtime itself' : ''}.`)
