import { resolve } from 'node:path'
import { spawn } from 'bun'
import { buildMacOSApp } from './build-app'

const selfTest = process.argv.includes('--self-test')
const appPath = await buildMacOSApp()
const executable = resolve(appPath, 'Contents/MacOS/NitroMacOSExample')

const env: Record<string, string | undefined> = selfTest
  ? {
      ...process.env,
      NITRO_MACOS_SELF_TEST: '1',
    }
  : { ...process.env }

const proc = spawn([executable], {
  env: env,
  stdout: 'inherit',
  stderr: 'inherit',
})
const exitCode = await proc.exited
if (exitCode !== 0) {
  process.exit(exitCode)
}
