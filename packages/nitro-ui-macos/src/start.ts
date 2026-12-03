import { join, resolve } from 'node:path'
import { readMacOSConfig, readOptionalAppConfig } from './config'
import { fileExists } from './files'
import { packageDirectory, resolutionRoots } from './packageDirectory'
import { verifyInstalledVersions } from './versions'

export interface StartOptions {
  root: string
  port?: number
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

  const roots = resolutionRoots(root)
  await verifyInstalledVersions({ root: root, searchRoots: roots, layoutEngine: layoutEngine })

  const bundlerDir = packageDirectory('nitro-ui-bundler', roots)
  const preloadPath = resolve(import.meta.dir, 'preload.ts')
  const devEntry = join(bundlerDir, 'src/dev.ts')

  const env: Record<string, string | undefined> = {
    ...process.env,
    NITRO_UI_MACOS_BUNDLER_INLINE_PLATFORM: join(bundlerDir, 'src/inlinePlatform.ts'),
  }
  if (port !== undefined) {
    env.NITRO_DEV_SERVER_URL = `http://localhost:${port}`
  }

  const server = Bun.spawn(
    [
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
    ],
    {
      cwd: root,
      env: env,
      stdin: 'inherit',
      stdout: 'inherit',
      stderr: 'inherit',
    },
  )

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
