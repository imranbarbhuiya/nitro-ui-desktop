import { join, resolve } from 'node:path'

export interface BundleOptions {
  /** The CLI's `src/`, whose `preload.ts` makes the bundler build for its platform and whose `runtimeFirst.ts` it runs first. */
  cli: string
  /** nitro-ui-bundler's directory. */
  bundler: string
  root: string
  entry: string
  output: string
  assetCatalog: string
  reactCompiler: boolean
  /** app.json's `bundler.plugins`. */
  plugins: unknown
  envFile?: string
  /** What a Release build writes besides the bundle; a Debug build without it. */
  release?: { frameworkSource: string; sourceMap: string }
}

/** The command that runs bundleWorker.ts, which bundles the app. */
export function bundleWorkerCommand(options: BundleOptions): string[] {
  const command = [
    process.execPath,
    '--preload',
    join(options.cli, 'preload.ts'),
    resolve(import.meta.dir, 'bundleWorker.ts'),
    '--bundler',
    options.bundler,
    '--runtime-first',
    join(options.cli, 'runtimeFirst.ts'),
    '--mode',
    options.release === undefined ? 'debug' : 'release',
    '--entry',
    options.entry,
    '--output',
    options.output,
    '--asset-catalog',
    options.assetCatalog,
    '--react-compiler',
    String(options.reactCompiler),
    '--root',
    options.root,
    '--plugins',
    JSON.stringify(options.plugins),
  ]
  if (options.envFile !== undefined) command.push('--env-file', options.envFile)
  if (options.release !== undefined) command.push('--framework-source', options.release.frameworkSource, '--sourcemap-output', options.release.sourceMap)
  return command
}
