// Refreshes the website's captures of this app (site/src/assets/captures). Builds the Release app, runs its capture
// run (NITRO_DEMO_CAPTURE_DIR) with no Dock icon and without taking focus, and hands the PNGs it saved to
// site/scripts/captures.ts, which writes the WebP files and manifest.json.
//
//   bun run captures [--skip-build] [--jobs <n>] [--scratch-path <dir>]
//
// --skip-build reuses macos/build/release; the other options go to `nitro-ui-macos build`.
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const appDir = join(import.meta.dir, '..')
const siteDir = join(appDir, '..', '..', 'site')
/** The capture run takes well under a minute. One that is still going after this is stuck, so it is stopped. */
const CAPTURE_TIMEOUT_MS = 180_000

const args = process.argv.slice(2)
const skipBuild = args.includes('--skip-build')
const buildArgs = args.filter((arg) => arg !== '--skip-build')

async function run(command: string[], options: { cwd: string; env?: Record<string, string>; timeout?: number }) {
  const child = Bun.spawn(command, {
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
    stdio: ['ignore', 'inherit', 'inherit'],
    timeout: options.timeout,
  })
  const code = await child.exited
  if (child.signalCode !== null) throw new Error(`${command[0]} was stopped (${child.signalCode}).`)
  if (code !== 0) throw new Error(`${command[0]} exited with ${code}.`)
}

if (!existsSync(join(siteDir, 'node_modules', 'takumi-js'))) {
  throw new Error('The website has no dependencies installed. Run `bun install` in site/ first.')
}

if (!skipBuild) {
  await run([process.execPath, 'run', 'nitro-ui-macos', 'build', '--release', ...buildArgs], { cwd: appDir })
}

const { name, product } = (await Bun.file(join(appDir, 'macos/config.json')).json()) as { name: string; product: string }
const executable = join(appDir, 'macos/build/release', `${name}.app`, 'Contents/MacOS', product)
if (!existsSync(executable)) throw new Error(`${executable} doesn't exist. Run without --skip-build.`)

const rawDir = await mkdtemp(join(tmpdir(), 'nitro-demo-captures-'))
try {
  // In US English whatever this Mac is set to, so the date picker reads the same wherever the captures are made.
  await run([executable, '-AppleLanguages', '(en)', '-AppleLocale', 'en_US'], {
    cwd: appDir,
    env: { NITRO_DEMO_AUTOPILOT: '1', NITRO_DEMO_HEADLESS: '1', NITRO_DEMO_CAPTURE_DIR: rawDir },
    timeout: CAPTURE_TIMEOUT_MS,
  })
  await run([process.execPath, 'scripts/captures.ts', rawDir], { cwd: siteDir })
} catch (error) {
  console.error(`The PNGs saved so far are in ${rawDir}.`)
  throw error
}
await rm(rawDir, { recursive: true, force: true })
