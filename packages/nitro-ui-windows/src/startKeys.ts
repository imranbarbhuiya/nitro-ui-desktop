import { fileURLToPath } from 'node:url'
import { installDevServerKeys, type DevServerKey, type RefusedDevServerKey } from '#tooling/devServerKeys'

/** Set by `start` for the dev server it spawns: the root when the app has a Windows project to build, the port always. */
export const START_ROOT_VARIABLE = 'NITRO_UI_WINDOWS_START_ROOT'
export const START_PORT_VARIABLE = 'NITRO_UI_WINDOWS_START_PORT'
export const START_ENV_FILE_VARIABLE = 'NITRO_UI_WINDOWS_START_ENV_FILE'

/** The address `start` listens on and `run` connects to. The app runs on this PC, so nothing else needs to reach it. */
export const DEV_SERVER_HOST = '127.0.0.1'

export const DEFAULT_DEV_SERVER_PORT = 8081

/** The dev server URL for `port` on this PC. */
export function devServerURL(port: number | string): string {
  return `http://${DEV_SERVER_HOST}:${port}`
}

/** The `nitro-ui-windows run` command that builds (or only launches) the app against the dev server on `port`. */
export function launchCommand(options: { bun: string; cli: string; root: string; port: string; envFile?: string; skipBuild: boolean }): string[] {
  const command = [options.bun, options.cli, 'run', '--root', options.root, '--server', devServerURL(options.port)]
  if (options.skipBuild) command.push('--skip-build')
  else if (options.envFile !== undefined) command.push('--env-file', options.envFile)
  return command
}

export function launchKeys(options: { bun: string; cli: string; root: string; port: string; envFile?: string }): DevServerKey[] {
  return [
    { text: 'd', label: 'd', description: 'Build and open Windows', command: launchCommand({ ...options, skipBuild: false }) },
    { text: 'D', label: 'shift+d', description: 'Open Windows without building', command: launchCommand({ ...options, skipBuild: true }) },
  ]
}

/**
 * The dev server's iOS and Android keys: this one serves Windows bundles, which an iOS or Android app can't run. They
 * leave its help, and pressing one says where to run those apps instead.
 */
export const REFUSED_KEYS: readonly RefusedDevServerKey[] = [
  { text: 'i', label: 'i', platform: 'iOS' },
  { text: 'I', label: 'shift+i', platform: 'iOS' },
  { text: 'a', label: 'a', platform: 'Android' },
  { text: 'A', label: 'shift+a', platform: 'Android' },
].map(({ text, label, platform }) => ({
  text: text,
  label: label,
  message: `\`${label}\` opens ${platform}, and this dev server builds Windows bundles only. Run ${platform} apps against \`nitro-ui start\` instead.`,
}))

/**
 * In the dev server `start` runs this preload in: takes out its iOS and Android keys (REFUSED_KEYS), and adds `d` and
 * `shift+d` when the app has a Windows project to build. Does nothing in any other process.
 */
export function installStartKeys(): void {
  const root = process.env[START_ROOT_VARIABLE]
  const port = process.env[START_PORT_VARIABLE]
  const envFile = process.env[START_ENV_FILE_VARIABLE]
  // `run` preloads this file into its bundler too; it must not take the keys again.
  delete process.env[START_ROOT_VARIABLE]
  delete process.env[START_PORT_VARIABLE]
  delete process.env[START_ENV_FILE_VARIABLE]
  if (port === undefined || port === '') return
  const hasProject = root !== undefined && root !== ''
  installDevServerKeys({
    keys: hasProject ? launchKeys({ bun: process.execPath, cli: fileURLToPath(new URL('./cli.ts', import.meta.url)), root: root, port: port, envFile: envFile }) : [],
    refused: REFUSED_KEYS,
    busyMessage: 'A Windows build is already running.',
    cwd: hasProject ? root : process.cwd(),
    env: process.env,
  })
}
