import { chmod, copyFile, mkdir, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { spawn } from 'bun'
import { bundleMacOS } from './bundle'

const appRoot = resolve(import.meta.dir, '..')
const macosDir = resolve(appRoot, 'macos')
const buildDir = resolve(appRoot, 'build')
const appBundlePath = resolve(buildDir, 'NitroUIExample.app')

async function runOrThrow(command: string[], cwd: string, env: Record<string, string | undefined>): Promise<void> {
  const proc = spawn(command, {
    cwd: cwd,
    env: env,
    stdout: 'inherit',
    stderr: 'inherit',
  })
  const exitCode = await proc.exited
  if (exitCode !== 0) {
    throw new Error(`Command failed (${exitCode}): ${command.join(' ')}`)
  }
}

export async function buildMacOSApp(): Promise<string> {
  const bundleFile = await bundleMacOS()
  const env: Record<string, string | undefined> = {
    ...process.env,
    NITRO_UI_PLATFORM: 'macos',
  }

  await runOrThrow(
    ['swift', 'build', '-j', '4', '--package-path', macosDir, '--product', 'NitroMacOSExample'],
    appRoot,
    env
  )

  const binarySource = resolve(macosDir, '.build/debug/NitroMacOSExample')
  const contentsDir = resolve(appBundlePath, 'Contents')
  const macOSBinDir = resolve(contentsDir, 'MacOS')
  const resourcesDir = resolve(contentsDir, 'Resources')

  await rm(appBundlePath, { recursive: true, force: true })
  await mkdir(macOSBinDir, { recursive: true })
  await mkdir(resourcesDir, { recursive: true })

  const binaryDestination = resolve(macOSBinDir, 'NitroMacOSExample')
  await copyFile(binarySource, binaryDestination)
  await chmod(binaryDestination, 0o755)
  await copyFile(resolve(macosDir, 'Info.plist'), resolve(contentsDir, 'Info.plist'))
  await copyFile(bundleFile, resolve(resourcesDir, 'main.js'))

  await runOrThrow(['codesign', '--force', '--sign', '-', appBundlePath], appRoot, process.env)
  return appBundlePath
}

if (import.meta.main) {
  const appPath = await buildMacOSApp()
  console.log(`Built ${appPath}`)
}
