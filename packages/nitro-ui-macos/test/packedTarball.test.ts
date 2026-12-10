import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { packageDirectory } from '#tooling/packageDirectory'
import { runCapture } from '#tooling/run'

// Packs nitro-ui-macos the way CI and releases do, installs the tarball into an app outside the workspace, and runs it
// from there, so a file the tarball misses (such as the shared tooling) fails here instead of for users.

const repoRoot = resolve(import.meta.dir, '../../..')
const toolingSource = join(repoRoot, 'packages/desktop-tooling/src')
let directory: string
let app: string
let installed: string

async function runOrThrow(command: string[], cwd: string, env?: Record<string, string | undefined>): Promise<string> {
  const result = await runCapture(command, { cwd: cwd, env: env })
  if (result.exitCode !== 0) {
    throw new Error(`${command.join(' ')} exited with ${result.exitCode}:\n${result.stdout}\n${result.stderr}`)
  }
  return result.stdout
}

beforeAll(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), 'nitro-macos-packed-')))
  const tarballs = join(directory, 'tarballs')
  await runOrThrow([process.execPath, 'scripts/pack.ts', 'packages/nitro-ui-macos', '--destination', tarballs], repoRoot)
  const [tarball] = await readdir(tarballs)
  if (tarball === undefined) throw new Error('scripts/pack.ts wrote no tarball')

  app = join(directory, 'app')
  await mkdir(app)
  await writeFile(
    join(app, 'package.json'),
    JSON.stringify({ name: 'packed-app', private: true, type: 'module', dependencies: { 'nitro-ui-macos': join(tarballs, tarball) } }),
  )
  await runOrThrow([process.execPath, 'install'], app)
  installed = await realpath(join(app, 'node_modules/nitro-ui-macos'))
}, 240_000)

// Deleting the installed node_modules can take longer than bun's 5 s hook default, on Windows especially.
afterAll(async () => {
  await rm(directory, { recursive: true, force: true })
}, 60_000)

describe('packed nitro-ui-macos tarball', () => {
  test('installs outside the workspace with the shared tooling inside it', async () => {
    expect(installed.startsWith(`${directory}${sep}`)).toBe(true)
    const manifest = await readFile(join(installed, 'package.json'), 'utf8')
    expect(JSON.parse(manifest).imports).toEqual({ '#tooling/*': './src/shared/*.ts' })
    expect(manifest).not.toContain('@nitro-ui-desktop/tooling')
    expect(manifest).not.toContain('workspace:')
    expect(manifest).not.toContain('prepack')
    expect((await readdir(join(installed, 'src/shared'))).sort()).toEqual((await readdir(toolingSource)).sort())
  })

  test('loads every CLI module from the installed copy', async () => {
    // Entry points run on import, and the app-side Platform modules need the native runtime; other tests run those.
    const skipped = new Set(['cli.ts', 'bundleWorker.ts', 'preload.ts', 'index.ts', 'Platform.ts'])
    const modules = (await readdir(join(installed, 'src'))).filter((file) => file.endsWith('.ts') && skipped.has(file) === false)
    const imports = modules.map((file) => `await import(${JSON.stringify(join(installed, 'src', file))})`).join('\n')
    await writeFile(join(app, 'load.ts'), `${imports}\nconsole.log('loaded')\n`)
    expect((await runOrThrow([process.execPath, 'load.ts'], app)).trim()).toBe('loaded')
  })

  test('runs the installed CLI', async () => {
    const help = await runOrThrow([join(app, 'node_modules/.bin/nitro-ui-macos'), '--help'], app)
    expect(help).toContain('Usage: nitro-ui-macos <command> [options]')
    await runOrThrow([join(app, 'node_modules/.bin/nitro-ui-macos'), 'init', '--name', 'Packed App'], app)
    expect(await readFile(join(app, 'macos/config.json'), 'utf8')).toContain('"name": "Packed App"')
    expect(await readFile(join(app, 'AGENTS.md'), 'utf8')).toContain('## macOS')
  })

  test('inlines Platform for macOS through the installed preload', async () => {
    const bundlerDir = packageDirectory('nitro-ui-bundler', [installed])
    await mkdir(join(app, 'bundle/node_modules'), { recursive: true })
    await symlink(packageDirectory('nitro-ui-core', [installed]), join(app, 'bundle/node_modules/nitro-ui-core'))
    const entry = join(app, 'bundle/entry.ts')
    const output = join(app, 'bundle/out.js')
    await writeFile(
      entry,
      `import { Platform } from 'nitro-ui-core'
export const os = Platform.OS
export const selected = Platform.select({ macos: 'macos-ok', ios: 'ios-no', android: 'android-no' })
`,
    )
    await writeFile(
      join(app, 'bundle/run.ts'),
      `import { bundle } from ${JSON.stringify(join(bundlerDir, 'src/bundle.ts'))}
await bundle(${JSON.stringify(entry)}, ${JSON.stringify(output)}, { mode: 'development', platform: 'ios', reactCompiler: false })
`,
    )
    await runOrThrow([process.execPath, '--preload', join(installed, 'src/preload.ts'), 'bundle/run.ts'], app, {
      ...process.env,
      NITRO_UI_MACOS_BUNDLER_INLINE_PLATFORM: join(bundlerDir, 'src/inlinePlatform.ts'),
    })
    const bundled = await readFile(output, 'utf8')
    expect(bundled).toContain('"macos"')
    expect(bundled).toContain('macos-ok')
    expect(bundled).not.toContain('ios-no')
    expect(bundled).not.toContain('android-no')
  })
})
