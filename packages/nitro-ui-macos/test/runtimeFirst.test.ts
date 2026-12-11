import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createContext, runInContext } from 'node:vm'
import { packageDirectory } from '#tooling/packageDirectory'
import { runCapture } from '#tooling/run'
import { packageRoot } from '../src/packageDirectory'

/** Bundles `entrySource` with the build worker and runs the bundle where, as in Hermes, nothing defines `console`. */
async function bundleAndRun(entrySource: string): Promise<{ logged: unknown[]; runtimeRuns: unknown }> {
  const root = await mkdtemp(join(tmpdir(), 'nitro-macos-runtime-first-'))
  try {
    const bundlerDir = packageDirectory('nitro-ui-bundler', [packageRoot()])
    // A stand-in for nitro-ui-runtime, which needs the native modules: it installs `console` like the real one.
    const runtimeDir = join(root, 'node_modules/nitro-ui-runtime')
    await mkdir(runtimeDir, { recursive: true })
    await writeFile(join(runtimeDir, 'package.json'), JSON.stringify({ name: 'nitro-ui-runtime', type: 'module', module: './index.js' }))
    await writeFile(
      join(runtimeDir, 'index.js'),
      `globalThis.runtimeRuns = (globalThis.runtimeRuns ?? 0) + 1
globalThis.console = { info: (message) => { globalThis.logged.push(message) } }
`,
    )
    await writeFile(join(root, 'first.ts'), `console.info('first module')\nexport {}\n`)
    const entry = join(root, 'app.ts')
    await writeFile(entry, entrySource)
    const output = join(root, 'bundle.js')
    const result = await runCapture(
      [
        process.execPath,
        '--preload',
        resolve(import.meta.dir, '../src/preload.ts'),
        resolve(import.meta.dir, '../src/bundleWorker.ts'),
        '--bundler', bundlerDir,
        '--mode', 'debug',
        '--entry', entry,
        '--output', output,
        '--asset-catalog', join(root, 'Images.xcassets'),
        '--react-compiler', 'false',
        '--root', root,
        '--plugins', '[]',
      ],
      {
        cwd: packageRoot(),
        env: { ...process.env, NITRO_UI_MACOS_BUNDLER_INLINE_PLATFORM: join(bundlerDir, 'src/inlinePlatform.ts') },
      },
    )
    if (result.exitCode !== 0) {
      throw new Error(`bundleWorker failed (${result.exitCode}):\n${result.stdout}\n${result.stderr}`)
    }
    const context = createContext({ logged: [] })
    runInContext('delete globalThis.console', context)
    expect(runInContext('typeof console', context)).toBe('undefined')
    runInContext(await Bun.file(output).text(), context)
    return { logged: runInContext('logged', context), runtimeRuns: runInContext('runtimeRuns', context) }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

describe('nitro-ui-runtime in a bundle built without the dev server', () => {
  test('runs before a module the entry imports ahead of it', async () => {
    const run = await bundleAndRun(`import './first'\nimport 'nitro-ui-runtime'\nconsole.info('entry')\n`)
    expect(run).toEqual({ logged: ['first module', 'entry'], runtimeRuns: 1 })
  })

  test('runs before the entry of an app that never imports it', async () => {
    const run = await bundleAndRun(`import './first'\nconsole.info('entry')\n`)
    expect(run).toEqual({ logged: ['first module', 'entry'], runtimeRuns: 1 })
  })
})
