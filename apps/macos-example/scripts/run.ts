import { resolve } from 'node:path'
import { spawn } from 'bun'
import { buildMacOSApp } from './build-app'
import type { BuildConfiguration } from './bundle'

const selfTest = process.argv.includes('--self-test')
const configuration: BuildConfiguration = process.argv.includes('--release') ? 'release' : 'debug'
const appPath = await buildMacOSApp(configuration)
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
