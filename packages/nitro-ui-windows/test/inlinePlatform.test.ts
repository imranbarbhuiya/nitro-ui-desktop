import { afterAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rolldown } from 'rolldown'
import { rendererIOSModules } from '#tooling/inlinePlatform'
import { packageDirectory } from '#tooling/packageDirectory'
import { inlinePlatform } from '../src/inlinePlatform'
import { packageRoot } from '../src/packageDirectory'

const directories: string[] = []

afterAll(async () => {
  await Promise.all(directories.map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('inlinePlatform (Windows)', () => {
  const hostConfig = join(packageDirectory('nitro-ui-renderer', [packageRoot()]), 'src/NitroRendererHostConfig.ts')

  test('the reconciler host config is the module that reads Platform as iOS', () => {
    expect(rendererIOSModules.some((pattern) => pattern.test(hostConfig))).toBe(true)
  })

  // `Platform` reads as iOS in the whole module, so every read there, and every use of what it turns on, has to be
  // checked against the Windows renderer: the image views' dispose (HybridImageView::dispose) is.
  test('the host config reads Platform only to dispose deleted Image views', async () => {
    const lines = (await readFile(hostConfig, 'utf8')).split('\n').filter((line) => /nitro-ui-core|\b(?:Platform|disposesImageViews)\b/.test(line))
    expect(lines.map((line) => line.trim())).toEqual([
      'import { Platform } from "nitro-ui-core";',
      'const disposesImageViews = Platform.OS === "ios";',
      'if (disposesImageViews && type === "Image") {',
      'if (disposesImageViews && disposedViews.has(instance)) return;',
    ])
  })

  test('a Windows bundle reads Platform as iOS in the host config and as Windows elsewhere', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'nitro-windows-platform-test-'))
    directories.push(directory)
    for (const name of ['nitro-ui-core', 'nitro-ui-renderer']) {
      await mkdir(join(directory, 'node_modules', name, 'src'), { recursive: true })
      await writeFile(
        join(directory, 'node_modules', name, 'package.json'),
        JSON.stringify({ name: name, type: 'module', exports: { '.': './src/index.ts' } }),
      )
    }
    await writeFile(join(directory, 'node_modules/nitro-ui-core/src/index.ts'), "export { Platform } from './Platform'\n")
    await writeFile(join(directory, 'node_modules/nitro-ui-core/src/Platform.ts'), "export const Platform = { OS: 'ios', select(values: Record<string, unknown>) { return values.ios } }\n")
    await writeFile(join(directory, 'node_modules/nitro-ui-renderer/src/index.ts'), "export { disposesImageViews } from './NitroRendererHostConfig'\n")
    await writeFile(
      join(directory, 'node_modules/nitro-ui-renderer/src/NitroRendererHostConfig.ts'),
      "import { Platform } from 'nitro-ui-core'\nexport const disposesImageViews = Platform.OS === 'ios'\n",
    )
    const entry = join(directory, 'entry.ts')
    await writeFile(
      entry,
      "import { Platform } from 'nitro-ui-core'\nimport { disposesImageViews } from 'nitro-ui-renderer'\nexport const os = Platform.OS\nexport { disposesImageViews }\n",
    )
    for (const platform of ['ios', 'android'] as const) {
      const build = await rolldown({ input: entry, plugins: [inlinePlatform(platform)], platform: 'neutral' })
      const generated = await build.generate({ format: 'iife', name: 'TestBundle' })
      await build.close()
      const code = generated.output[0]?.code ?? ''
      const value: unknown = new Function(`${code}\nreturn TestBundle;`)()
      expect(value).toEqual(platform === 'ios' ? { os: 'windows', disposesImageViews: true } : { os: 'android', disposesImageViews: false })
    }
  })
})
