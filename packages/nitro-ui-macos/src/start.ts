import { join, resolve } from 'node:path'
import { assertPortAvailable, requestedPort } from '#tooling/devServerPort'
import { writeEnvTypes } from '#tooling/envTypes'
import { displayPath, fileExists } from '#tooling/files'
import { packageDirectory } from '#tooling/packageDirectory'
import { stopOnSignals } from '#tooling/run'
import { appExecutablePath, appOutputPath, followAppOutput, streamAppLogs } from './appLogs'
import { devServerMarkerPath, writeDevServerMarker } from './devServerMarker'
import { readMacOSConfig, readOptionalAppConfig, type ResolvedMacOSConfig } from './config'
import { resolutionRoots } from './packageDirectory'
import { parseServerURL } from './runApp'
import { START_ENV_FILE_VARIABLE, START_PORT_VARIABLE, START_ROOT_VARIABLE } from './startKeys'
import { verifyInstalledVersions } from './versions'

interface StartOptions {
  root: string
  port?: number
  /** Replaces the app's `.env` files. */
  envFile?: string
}

/**
 * Prints the Debug app's native unified log messages and the stdout and stderr `run` saves. Its JS `console` output isn't
 * among them: the app sends that to the dev server, which prints it. Returns a function that stops both.
 */
async function showDebugAppLogs(root: string, config: ResolvedMacOSConfig): Promise<() => void> {
  const stopOutput = followAppOutput(appOutputPath(root, false))
  try {
    const stopLogs = await streamAppLogs(appExecutablePath(root, config, false), { javaScript: false })
    return () => {
      stopLogs()
      stopOutput()
    }
  } catch (error) {
    console.warn(`Native logs from the macOS app won't show here: ${error instanceof Error ? error.message : String(error)}`)
    return stopOutput
  }
}

export async function startMacOSDevServer(options: StartOptions): Promise<void> {
  const { root, port, envFile } = options
  // macos/config.json can only override the entry; everything else comes from app.json.
  const macConfig = (await fileExists(join(root, 'macos/config.json'))) ? await readMacOSConfig(root) : undefined
  const appConfig = await readOptionalAppConfig(root)
  const entryRelative = macConfig?.entry ?? appConfig.entry

  const effectivePort = requestedPort(port, process.env.NITRO_DEV_SERVER_URL, parseServerURL)
  // The dev server listens on every interface.
  await assertPortAvailable(effectivePort, { hosts: ['127.0.0.1', '0.0.0.0'] })

  const roots = resolutionRoots(root)
  await verifyInstalledVersions({ root: root, searchRoots: roots, layoutEngine: appConfig.layoutEngine })
  await writeEnvTypes(root, roots)

  const bundlerDir = packageDirectory('nitro-ui-bundler', roots)
  const preloadPath = resolve(import.meta.dir, 'preload.ts')
  const devEntry = join(bundlerDir, 'src/dev.ts')

  const env: Record<string, string | undefined> = {
    ...process.env,
    NITRO_UI_MACOS_BUNDLER_DIRECTORY: bundlerDir,
    // The dev server takes its port from this URL, and prints it.
    NITRO_DEV_SERVER_URL: `http://localhost:${effectivePort}`,
  }
  // The preload adds `d` and `shift+d` to the dev server's keys when there is a macOS project to build.
  if (macConfig !== undefined) {
    env[START_ROOT_VARIABLE] = root
    env[START_PORT_VARIABLE] = String(effectivePort)
    env[START_ENV_FILE_VARIABLE] = envFile
  }

  const spawnArgs = [
    process.execPath,
    '--preload',
    preloadPath,
    devEntry,
    resolve(root, entryRelative),
    '--ios-project',
    resolve(root, appConfig.ios.project),
    '--ios-scheme',
    appConfig.ios.scheme,
    '--react-compiler',
    String(appConfig.reactCompiler),
    '--root',
    resolve(root),
    '--plugins',
    JSON.stringify(appConfig.bundler.plugins),
  ]
  if (envFile !== undefined) spawnArgs.push('--env-file', envFile)

  console.log(
    'This dev server builds macOS bundles. Run iOS apps against `nitro-ui start` on another port; ' +
    'pressing `i` here would give the iOS app the macOS bundle.',
  )
  const server = Bun.spawn(spawnArgs, {
    cwd: root,
    env: env,
    stdin: 'inherit',
    stdout: 'inherit',
    stderr: 'inherit',
  })

  const removeSignalHandlers = stopOnSignals(server)
  let removeMarker = () => {}
  let stopAppLogs = () => {}
  try {
    try {
      removeMarker = await writeDevServerMarker(root, effectivePort)
    } catch (error) {
      // Without the marker `run` would take this server for someone else's: stop it rather than leave it serving.
      server.kill()
      await server.exited
      throw new Error(`Can't record the dev server in ${displayPath(devServerMarkerPath(root))}: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (macConfig !== undefined) stopAppLogs = await showDebugAppLogs(root, macConfig)
    const exitCode = await server.exited
    if (exitCode !== 0) {
      process.exitCode = exitCode
    }
  } finally {
    stopAppLogs()
    removeSignalHandlers()
    removeMarker()
  }
}
