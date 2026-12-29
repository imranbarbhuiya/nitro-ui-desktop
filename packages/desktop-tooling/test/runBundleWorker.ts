import { join } from 'node:path'
import { bundleWorkerCommand } from '../src/bundle'
import { packageDirectory } from '../src/packageDirectory'
import { runCapture } from '../src/run'

/** Bundles `entry` as a CLI's Debug build does, with the installed bundler, and returns the bundle's code. */
export async function runBundleWorker(options: { cli: string; bundlerVariable: string; root: string; entry: string; plugins?: unknown[] }): Promise<string> {
  const { cli, bundlerVariable, root, entry, plugins = [] } = options
  const bundler = packageDirectory('nitro-ui-bundler', [join(cli, '..')])
  const output = join(root, 'bundle.js')
  const result = await runCapture(
    bundleWorkerCommand({ cli: cli, bundler: bundler, root: root, entry: entry, output: output, assetCatalog: join(root, 'assets'), reactCompiler: false, plugins: plugins }),
    { cwd: join(cli, '..'), env: { ...process.env, [bundlerVariable]: bundler } },
  )
  if (result.exitCode !== 0) throw new Error(`bundleWorker failed (${result.exitCode}):\n${result.stdout}\n${result.stderr}`)
  return Bun.file(output).text()
}
