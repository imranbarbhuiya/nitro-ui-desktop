import { fileURLToPath } from 'node:url'
import { installDevServerKeys, type DevServerKey } from '#tooling/devServerKeys'

/** Set by `start` for the dev server it spawns, when the app has a Windows project to build. */
export const START_ROOT_VARIABLE = 'NITRO_UI_WINDOWS_START_ROOT'
export const START_PORT_VARIABLE = 'NITRO_UI_WINDOWS_START_PORT'

/** The address `start` listens on and `run` connects to. The app runs on this PC, so nothing else needs to reach it. */
export const DEV_SERVER_HOST = '127.0.0.1'

export const DEFAULT_DEV_SERVER_PORT = 8081

/** The dev server URL for `port` on this PC. */
export function devServerURL(port: number | string): string {
  return `http://${DEV_SERVER_HOST}:${port}`
}

/** The `nitro-ui-windows run` command that builds (or only launches) the app against the dev server on `port`. */
export function launchCommand(options: { bun: string; cli: string; root: string; port: string; skipBuild: boolean }): string[] {
  const command = [options.bun, options.cli, 'run', '--root', options.root, '--server', devServerURL(options.port)]
  if (options.skipBuild) command.push('--skip-build')
  return command
}

export function launchKeys(options: { bun: string; cli: string; root: string; port: string }): DevServerKey[] {
  return [
    { text: 'd', label: 'd', description: 'Build and open Windows', command: launchCommand({ ...options, skipBuild: false }) },
    { text: 'D', label: 'shift+d', description: 'Open Windows without building', command: launchCommand({ ...options, skipBuild: true }) },
  ]
}

/** Adds `d` and `shift+d` to the dev server `start` runs this preload in. Does nothing in any other process. */
export function installStartKeys(): void {
  const root = process.env[START_ROOT_VARIABLE]
  const port = process.env[START_PORT_VARIABLE]
  // `run` preloads this file into its bundler too; it must not take the keys again.
  delete process.env[START_ROOT_VARIABLE]
  delete process.env[START_PORT_VARIABLE]
  if (root === undefined || root === '' || port === undefined || port === '') return
  installDevServerKeys({
    keys: launchKeys({ bun: process.execPath, cli: fileURLToPath(new URL('./cli.ts', import.meta.url)), root: root, port: port }),
    busyMessage: 'A Windows build is already running.',
    cwd: root,
    env: process.env,
  })
}
