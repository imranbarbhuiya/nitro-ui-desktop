import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { packageDirectory } from '#tooling/packageDirectory'
import { runCapture } from '#tooling/run'
import { readOptionalAppConfig } from '../src/config'
import { packageRoot } from '../src/packageDirectory'

describe('bundler plugins from app.json', () => {
  test('defaults to none and rejects an entry that is not a module or [module, options]', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nitro-macos-plugins-config-'))
    try {
      expect((await readOptionalAppConfig(root)).bundler.plugins).toEqual([])
      await writeFile(join(root, 'app.json'), JSON.stringify({ bundler: { plugins: ['./a.ts', ['b', { verbose: true }]] } }))
      expect((await readOptionalAppConfig(root)).bundler.plugins).toEqual(['./a.ts', ['b', { verbose: true }]])
      await writeFile(join(root, 'app.json'), JSON.stringify({ bundler: { plugins: [42] } }))
      await expect(readOptionalAppConfig(root)).rejects.toThrow('bundler.plugins.0')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('the build worker runs them in the macOS bundle, with their options', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nitro-macos-plugins-build-'))
    try {
      const bundlerDir = packageDirectory('nitro-ui-bundler', [packageRoot()])
      await mkdir(join(root, 'node_modules'), { recursive: true })
      // The worker makes every bundle run nitro-ui-runtime first, so the app needs it installed like a real one.
      for (const name of ['nitro-ui-core', 'nitro-ui-runtime']) {
        await symlink(packageDirectory(name, [packageRoot()]), join(root, 'node_modules', name))
      }
      await writeFile(
        join(root, 'greeting.ts'),
        `export default function greeting(context, options) {
  return {
    name: 'greeting',
    resolveId(id) { return id === 'virtual:greeting' ? '\\0greeting' : null },
    load(id) {
      if (id !== '\\0greeting') return null
      const value = { text: options.text, platform: context.platform, mode: context.mode }
      return { code: 'export default ' + JSON.stringify(value), moduleType: 'js' }
    },
  }
}
`,
      )
      const entry = join(root, 'app.ts')
      await writeFile(
        entry,
        `import { Platform } from 'nitro-ui-core'
import greeting from 'virtual:greeting'
export const os = Platform.OS
export const fromPlugin = greeting
`,
      )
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
          '--plugins', JSON.stringify([['./greeting.ts', { text: 'hello from a plugin' }]]),
        ],
        {
          cwd: packageRoot(),
          env: { ...process.env, NITRO_UI_MACOS_BUNDLER_INLINE_PLATFORM: join(bundlerDir, 'src/inlinePlatform.ts') },
        },
      )
      if (result.exitCode !== 0) {
        throw new Error(`bundleWorker failed (${result.exitCode}):\n${result.stdout}\n${result.stderr}`)
      }
      const bundled = await Bun.file(output).text()
      expect(bundled).toContain('hello from a plugin')
      // The plugin sees the iOS build the macOS bundle is made from; Platform.OS still becomes 'macos'.
      expect(bundled).toContain('"platform": "ios"')
      expect(bundled).toContain('"development"')
      expect(bundled).toMatch(/os = "macos"/)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('the release build worker passes them and the source map path to bundleStaticFramework', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nitro-macos-plugins-release-'))
    try {
      // A stand-in bundler that records what the worker calls it with.
      const bundlerDir = join(root, 'bundler')
      await mkdir(join(bundlerDir, 'src'), { recursive: true })
      await writeFile(
        join(bundlerDir, 'src/release.ts'),
        `import { writeFileSync } from 'node:fs'
export function bundleStaticFramework(...args: unknown[]) {
  writeFileSync(args[1] as string, JSON.stringify(args))
}
`,
      )
      const output = join(root, 'main.hbc')
      const plugins = ['./a.ts', ['b', { verbose: true }]]
      const result = await runCapture(
        [
          process.execPath,
          resolve(import.meta.dir, '../src/bundleWorker.ts'),
          '--bundler', bundlerDir,
          '--mode', 'release',
          '--entry', join(root, 'app.ts'),
          '--output', output,
          '--asset-catalog', join(root, 'Images.xcassets'),
          '--framework-source', join(root, 'NitroUIFramework.c'),
          '--sourcemap-output', join(root, 'main.hbc.map'),
          '--react-compiler', 'true',
          '--root', root,
          '--plugins', JSON.stringify(plugins),
        ],
        { cwd: packageRoot() },
      )
      if (result.exitCode !== 0) {
        throw new Error(`bundleWorker failed (${result.exitCode}):\n${result.stdout}\n${result.stderr}`)
      }
      const args: unknown = JSON.parse(await Bun.file(output).text())
      expect(args).toEqual([
        join(root, 'app.ts'),
        output,
        join(root, 'NitroUIFramework.c'),
        join(root, 'Images.xcassets'),
        'ios',
        true,
        // `runtimeFirst` goes ahead of the app's plugins.
        { root: root, entries: [[resolve(import.meta.dir, '../src/runtimeFirst.ts'), { entry: join(root, 'app.ts') }], ...plugins] },
        join(root, 'main.hbc.map'),
      ])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
