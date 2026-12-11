import { describe, expect, test } from 'bun:test'
import { realpathSync } from 'node:fs'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createContext, runInContext } from 'node:vm'
import { packageDirectory } from '#tooling/packageDirectory'
import { runCapture } from '#tooling/run'
import { packageRoot } from '../src/packageDirectory'

const RUNTIME_STUB = `globalThis.runtimeRuns = (globalThis.runtimeRuns ?? 0) + 1
globalThis.console = { info: (message) => { globalThis.logged.push(message) } }
`

/** The 8.3 short spelling of an existing Windows path (`C:\\Users\\RUNNER~1\\...`), or the path itself where there is none. */
function shortPath(path: string): string {
  if (process.platform !== 'win32') return path
  const { dlopen, FFIType, ptr } = require('bun:ffi') as typeof import('bun:ffi')
  const kernel32 = dlopen('kernel32.dll', { GetShortPathNameW: { args: [FFIType.ptr, FFIType.ptr, FFIType.u32], returns: FFIType.u32 } })
  try {
    const input = Buffer.from(`${path}\0`, 'utf16le')
    const output = Buffer.alloc(2 * 1024)
    const length = kernel32.symbols.GetShortPathNameW(ptr(input), ptr(output), 1024)
    return length > 0 && length < 1024 ? output.toString('utf16le', 0, length * 2) : path
  } finally {
    kernel32.close()
  }
}

async function writePackage(directory: string, name: string, source: string): Promise<void> {
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, 'package.json'), JSON.stringify({ name: name, type: 'module', module: './index.js' }))
  await writeFile(join(directory, 'index.js'), source)
}

interface App {
  entrySource: string
  entryName?: string
  /** `transitive` installs the runtime the way an isolated linker does: only `nitro-ui-renderer` can resolve it. */
  runtime?: 'direct' | 'transitive'
  /** Builds the app through the 8.3 short spelling of its folder, as a temp folder under a long user name is spelled. */
  shortRoot?: boolean
}

/** Bundles the app with the build worker and runs the bundle where, as in Hermes, nothing defines `console`. */
async function bundleAndRun({ entrySource, entryName = 'app.ts', runtime = 'direct', shortRoot = false }: App): Promise<{ logged: unknown[]; runtimeRuns: unknown }> {
  // The long, canonical spelling: on a hosted Windows runner `tmpdir()` is `C:\Users\RUNNER~1\...`, and a file reached
  // through a symlink resolves to its long spelling, which the bundler would take for another module.
  const canonical = realpathSync.native(await mkdtemp(join(tmpdir(), 'nitro-windows-runtime-first-')))
  const root = shortRoot ? shortPath(canonical) : canonical
  try {
    const bundlerDir = packageDirectory('nitro-ui-bundler', [packageRoot()])
    // A stand-in for nitro-ui-runtime, which needs the native modules: it installs `console` like the real one.
    if (runtime === 'direct') {
      await writePackage(join(root, 'node_modules/nitro-ui-runtime'), 'nitro-ui-runtime', RUNTIME_STUB)
    } else {
      const store = join(root, 'node_modules/.store/node_modules')
      await writePackage(join(store, 'nitro-ui-runtime'), 'nitro-ui-runtime', RUNTIME_STUB)
      await writePackage(join(store, 'nitro-ui-renderer'), 'nitro-ui-renderer', `import 'nitro-ui-runtime'\nexport function registerApp() {}\n`)
      // A junction: unlike a directory symlink it needs neither Developer Mode nor elevation on Windows.
      await symlink(join(store, 'nitro-ui-renderer'), join(root, 'node_modules/nitro-ui-renderer'), 'junction')
    }
    await writeFile(join(root, 'first.ts'), `console.info('first module')\nexport {}\n`)
    const entry = join(root, entryName)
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
        '--asset-catalog', join(root, 'assets'),
        '--react-compiler', 'false',
        '--root', root,
        '--plugins', '[]',
      ],
      {
        cwd: packageRoot(),
        env: { ...process.env, NITRO_UI_WINDOWS_BUNDLER_INLINE_PLATFORM: join(bundlerDir, 'src/inlinePlatform.ts') },
      },
    )
    if (result.exitCode !== 0) {
      throw new Error(`bundleWorker failed (${result.exitCode}):\n${result.stdout}\n${result.stderr}`)
    }
    const context = createContext({ logged: [] })
    runInContext('delete globalThis.console', context)
    expect(runInContext('typeof console', context)).toBe('undefined')
    runInContext(await Bun.file(output).text(), context)
    return { logged: runInContext('logged', context), runtimeRuns: runInContext('globalThis.runtimeRuns', context) }
  } finally {
    await rm(canonical, { recursive: true, force: true })
  }
}

describe('nitro-ui-runtime in a Windows bundle (always built without a dev server)', () => {
  test('runs before a module the entry imports ahead of it', async () => {
    const run = await bundleAndRun({ entrySource: `import './first'\nimport 'nitro-ui-runtime'\nconsole.info('entry')\n` })
    expect(run).toEqual({ logged: ['first module', 'entry'], runtimeRuns: 1 })
  })

  test('runs before the entry of an app that never imports it', async () => {
    const run = await bundleAndRun({ entrySource: `import './first'\nconsole.info('entry')\n` })
    expect(run).toEqual({ logged: ['first module', 'entry'], runtimeRuns: 1 })
  })

  test('resolves when only the NitroUI packages of the app can reach it', async () => {
    const run = await bundleAndRun({
      runtime: 'transitive',
      entrySource: `import './first'\nimport { registerApp } from 'nitro-ui-renderer'\nregisterApp()\nconsole.info('entry')\n`,
    })
    expect(run).toEqual({ logged: ['first module', 'entry'], runtimeRuns: 1 })
  })

  // Where the volume keeps 8.3 names: an app folder spelled short still gets one copy of the runtime.
  test.skipIf(process.platform !== 'win32')('resolves it once for an app folder spelled with 8.3 short names', async () => {
    const run = await bundleAndRun({
      runtime: 'transitive',
      shortRoot: true,
      entrySource: `import './first'\nimport { registerApp } from 'nitro-ui-renderer'\nregisterApp()\nconsole.info('entry')\n`,
    })
    expect(run).toEqual({ logged: ['first module', 'entry'], runtimeRuns: 1 })
  })

  test('keeps a hashbang on the first line of the entry', async () => {
    const run = await bundleAndRun({ entrySource: `#!/usr/bin/env bun\nimport './first'\nconsole.info('entry')\n` })
    expect(run).toEqual({ logged: ['first module', 'entry'], runtimeRuns: 1 })
  })

  test('leaves a CommonJS entry alone', async () => {
    const run = await bundleAndRun({ entryName: 'app.cjs', entrySource: `globalThis.logged.push('entry')\n` })
    expect(run).toEqual({ logged: ['entry'], runtimeRuns: undefined })
  })
})
