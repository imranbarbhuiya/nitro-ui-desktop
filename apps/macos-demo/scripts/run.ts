import { resolve } from 'node:path'
import { spawn } from 'bun'
import { buildMacOSDemoApp } from './build-app'
import type { BuildConfiguration } from './bundle'

const demoMode = process.argv.includes('--demo')
const configuration: BuildConfiguration = process.argv.includes('--release') ? 'release' : 'debug'
const appPath = await buildMacOSDemoApp(configuration)
const executable = resolve(appPath, 'Contents/MacOS/NitroUIDesktopLab')

const env: Record<string, string | undefined> = demoMode
  ? {
      ...process.env,
      NITRO_DEMO_AUTOPILOT: '1',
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
