import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { readMacOSConfig, readOptionalAppConfig } from './config'
import { fileExists } from './files'
import { packageDirectory, resolutionRoots } from './packageDirectory'
import { verifyInstalledVersions } from './versions'

export interface StartOptions {
  root: string
  port?: number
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

export async function startMacOSDevServer(options: StartOptions): Promise<void> {
  const { root, port } = options
  let entryRelative: string
  let reactCompiler: boolean
  let iosProject: string
  let iosScheme: string
  let layoutEngine: string

  if (await fileExists(join(root, 'macos/config.json'))) {
    const config = await readMacOSConfig(root)
    entryRelative = config.entry
    reactCompiler = config.reactCompiler
    iosProject = config.iosProject
    iosScheme = config.iosScheme
    layoutEngine = config.layoutEngine
  } else {
    const appConfig = await readOptionalAppConfig(root)
    entryRelative = appConfig.entry
    reactCompiler = appConfig.reactCompiler
    iosProject = appConfig.ios.project
    iosScheme = appConfig.ios.scheme
    layoutEngine = appConfig.layoutEngine ?? 'nitro-ui-layout-starlight'
  }

  const effectivePort = resolveRequestedPort(port)
  await assertPortAvailable(effectivePort)

  const roots = resolutionRoots(root)
  await verifyInstalledVersions({ root: root, searchRoots: roots, layoutEngine: layoutEngine })

  const bundlerDir = packageDirectory('nitro-ui-bundler', roots)
  const preloadPath = resolve(import.meta.dir, 'preload.ts')
  const devEntry = join(bundlerDir, 'src/dev.ts')
  const devEntrySource = await readFile(devEntry, 'utf8')
  const supportsPluginsArgs = devEntrySource.includes("'plugins'") && devEntrySource.includes("'root'")

  const env: Record<string, string | undefined> = {
    ...process.env,
    NITRO_UI_MACOS_BUNDLER_INLINE_PLATFORM: join(bundlerDir, 'src/inlinePlatform.ts'),
  }
  if (port !== undefined) {
    env.NITRO_DEV_SERVER_URL = `http://localhost:${port}`
  }

  const spawnArgs = [
    process.execPath,
    '--preload',
    preloadPath,
    devEntry,
    resolve(root, entryRelative),
    '--ios-project',
    resolve(root, iosProject),
    '--ios-scheme',
    iosScheme,
    '--react-compiler',
    String(reactCompiler),
  ]
  if (supportsPluginsArgs) {
    spawnArgs.push('--root', root, '--plugins', '[]')
  }

  const server = Bun.spawn(spawnArgs, {
    cwd: root,
    env: env,
    stdin: 'inherit',
    stdout: 'inherit',
    stderr: 'inherit',
  })

  const forwardSignal = (signal: NodeJS.Signals): void => {
    try {
      server.kill(signal)
    } catch {
      // Child already exited.
    }
  }
  const onSigInt = (): void => forwardSignal('SIGINT')
  const onSigTerm = (): void => forwardSignal('SIGTERM')
  process.on('SIGINT', onSigInt)
  process.on('SIGTERM', onSigTerm)

  try {
    const exitCode = await server.exited
    if (exitCode !== 0) {
      process.exitCode = exitCode
    }
  } finally {
    process.off('SIGINT', onSigInt)
    process.off('SIGTERM', onSigTerm)
  }
}
