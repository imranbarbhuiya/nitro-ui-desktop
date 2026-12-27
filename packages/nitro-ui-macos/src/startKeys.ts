import { fileURLToPath } from 'node:url'
import { installDevServerKeys, type DevServerKey } from '#tooling/devServerKeys'

/** Set by `start` for the dev server it spawns, when the app has a macOS project to build. */
export const START_ROOT_VARIABLE = 'NITRO_UI_MACOS_START_ROOT'
export const START_PORT_VARIABLE = 'NITRO_UI_MACOS_START_PORT'
export const START_ENV_FILE_VARIABLE = 'NITRO_UI_MACOS_START_ENV_FILE'

/** The `nitro-ui-macos run` command that builds (or only launches) the app against the dev server on `port`. */
export function launchCommand(options: { bun: string; cli: string; root: string; port: string; envFile?: string; skipBuild: boolean }): string[] {
  const command = [options.bun, options.cli, 'run', '--root', options.root, '--server', `http://localhost:${options.port}`]
  if (options.skipBuild) command.push('--skip-build')
  else if (options.envFile !== undefined) command.push('--env-file', options.envFile)
  return command
}

export function launchKeys(options: { bun: string; cli: string; root: string; port: string; envFile?: string }): DevServerKey[] {
  return [
    { text: 'd', label: 'd', description: 'Build and open macOS', command: launchCommand({ ...options, skipBuild: false }) },
    { text: 'D', label: 'shift+d', description: 'Open macOS without building', command: launchCommand({ ...options, skipBuild: true }) },
  ]
}

/** Adds `d` and `shift+d` to the dev server `start` runs this preload in. Does nothing in any other process. */
export function installStartKeys(): void {
  const root = process.env[START_ROOT_VARIABLE]
  const port = process.env[START_PORT_VARIABLE]
  const envFile = process.env[START_ENV_FILE_VARIABLE]
  // `run` preloads this file into its bundler too; it must not take the keys again.
  delete process.env[START_ROOT_VARIABLE]
  delete process.env[START_PORT_VARIABLE]
  delete process.env[START_ENV_FILE_VARIABLE]
  if (root === undefined || root === '' || port === undefined || port === '') return
  installDevServerKeys({
    keys: launchKeys({ bun: process.execPath, cli: fileURLToPath(new URL('./cli.ts', import.meta.url)), root: root, port: port, envFile: envFile }),
    busyMessage: 'A macOS build is already running.',
    cwd: root,
    env: process.env,
  })
}
