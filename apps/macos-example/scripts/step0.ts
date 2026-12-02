import { resolve } from 'node:path'
import { spawn } from 'bun'

const appRoot = resolve(import.meta.dir, '..')
const macosDir = resolve(appRoot, 'macos')
const env: Record<string, string | undefined> = {
  ...process.env,
  NITRO_UI_PLATFORM: 'macos',
}

const buildProc = spawn(
  ['swift', 'build', '-j', '4', '--package-path', macosDir, '--product', 'NitroStep0'],
  {
    cwd: appRoot,
    env: env,
    stdout: 'inherit',
    stderr: 'inherit',
  }
)
const buildStatus = await buildProc.exited
if (buildStatus !== 0) {
  process.exit(buildStatus)
}

const binary = resolve(macosDir, '.build/debug/NitroStep0')
const runProc = spawn([binary], {
  cwd: appRoot,
  env: env,
  stdout: 'inherit',
  stderr: 'inherit',
})
const runStatus = await runProc.exited
if (runStatus !== 0) {
  process.exit(runStatus)
}
