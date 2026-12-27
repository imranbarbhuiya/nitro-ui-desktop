import { join, resolve } from 'node:path'
import { writeEnvTypes } from '#tooling/envTypes'
import { fileExists } from '#tooling/files'
import { packageDirectory } from '#tooling/packageDirectory'
import { stopOnSignals } from '#tooling/run'
import { appExecutablePath, appOutputPath, followAppOutput, streamAppLogs } from './appLogs'
import { writeDevServerMarker } from './devServerMarker'
import { readMacOSConfig, readOptionalAppConfig, type ResolvedMacOSConfig } from './config'
import { resolutionRoots } from './packageDirectory'
import { START_ENV_FILE_VARIABLE, START_PORT_VARIABLE, START_ROOT_VARIABLE } from './startKeys'
import { verifyInstalledVersions } from './versions'

interface StartOptions {
  root: string
  port?: number
  /** Replaces the app's `.env` files. */
  envFile?: string
}

function resolveRequestedPort(explicitPort: number | undefined): number {
  if (explicitPort !== undefined) return explicitPort
  const envURL = process.env.NITRO_DEV_SERVER_URL
  if (envURL !== undefined && envURL !== '') {
    try {
      const parsed = new URL(envURL)
      if (parsed.port !== '') {
        const numeric = Number(parsed.port)
        if (Number.isInteger(numeric) && numeric >= 1 && numeric <= 65535) {
          return numeric
        }
      }
    } catch {
      // Ignore malformed env URL and fall back to default port.
    }
  }
  return 8081
}

export async function assertPortAvailable(port: number): Promise<void> {
  const hosts = ['127.0.0.1', '0.0.0.0']
  for (const hostname of hosts) {
    let listener: { stop(closeActiveConnections?: boolean): void } | undefined
    try {
      listener = Bun.listen({
        hostname: hostname,
        port: port,
        socket: {
          data() {},
        },
      })
    } catch (error) {
      const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : ''
      const message = error instanceof Error ? error.message : String(error)
      if (
        code === 'EADDRINUSE' ||
        message.includes('EADDRINUSE') ||
        message.toLowerCase().includes('in use') ||
        message.includes('Failed to listen')
      ) {
        throw new Error(`Port ${port} is already in use. Stop the process using it or pass \`--port <port>\`.`)
      }
      throw error
    } finally {
      listener?.stop(true)
    }
  }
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

  const effectivePort = resolveRequestedPort(port)
  await assertPortAvailable(effectivePort)

  const roots = resolutionRoots(root)
  await verifyInstalledVersions({ root: root, searchRoots: roots, layoutEngine: appConfig.layoutEngine })
  await writeEnvTypes(root, roots)

  const bundlerDir = packageDirectory('nitro-ui-bundler', roots)
  const preloadPath = resolve(import.meta.dir, 'preload.ts')
  const devEntry = join(bundlerDir, 'src/dev.ts')

  const env: Record<string, string | undefined> = {
    ...process.env,
    NITRO_UI_MACOS_BUNDLER_DIRECTORY: bundlerDir,
  }
  if (port !== undefined) {
    env.NITRO_DEV_SERVER_URL = `http://localhost:${port}`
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
  const removeMarker = await writeDevServerMarker(root, effectivePort)
  const stopAppLogs = macConfig === undefined ? () => {} : await showDebugAppLogs(root, macConfig)

  try {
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
