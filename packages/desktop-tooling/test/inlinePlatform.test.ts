import { afterAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rolldown } from 'rolldown'
import { inlineDesktopPlatform, type DesktopPlatform } from '../src/inlinePlatform'

const directories: string[] = []

afterAll(async () => {
  await Promise.all(directories.map((directory) => rm(directory, { recursive: true, force: true })))
})

/** Bundles `source` with stand-in `nitro-ui-core`, `nitro-ui-macos`, and `nitro-ui-windows` packages and returns what it exports. */
async function bundle(
  desktop: DesktopPlatform,
  platform: 'ios' | 'android',
  source: string,
  iosModules: readonly RegExp[] = [],
): Promise<{ code: string; value: unknown }> {
  const directory = await mkdtemp(join(tmpdir(), 'desktop-tooling-platform-'))
  directories.push(directory)
  for (const name of ['nitro-ui-core', 'nitro-ui-macos', 'nitro-ui-windows']) {
    await mkdir(join(directory, 'node_modules', name, 'src'), { recursive: true })
    await writeFile(
      join(directory, 'node_modules', name, 'package.json'),
      JSON.stringify({ name: name, type: 'module', exports: { '.': './src/index.ts' } }),
    )
  }
  await writeFile(join(directory, 'node_modules/nitro-ui-core/src/index.ts'), "export { Platform } from './Platform'\n")
  await writeFile(
    join(directory, 'node_modules/nitro-ui-core/src/Platform.ts'),
    "export const Platform = { OS: 'ios', select(values: Record<string, unknown>) { return values.ios } }\n",
  )
  for (const name of ['nitro-ui-macos', 'nitro-ui-windows']) {
    await writeFile(join(directory, `node_modules/${name}/src/index.ts`), "export { Platform } from 'nitro-ui-core'\n")
  }
  const entry = join(directory, 'entry.ts')
  await writeFile(entry, source)

  const build = await rolldown({ input: entry, plugins: [inlineDesktopPlatform(desktop, platform, iosModules)], platform: 'neutral' })
  const generated = await build.generate({ format: 'iife', name: 'TestBundle' })
  await build.close()
  const code = generated.output[0]?.code
  if (code === undefined) throw new Error('Rolldown produced no output chunk')
  return { code: code, value: new Function(`${code}\nreturn TestBundle;`)() }
}

const source = (desktop: DesktopPlatform) => `import { Platform } from 'nitro-ui-${desktop}'
import { Platform as Core } from 'nitro-ui-core'
const dynamic = Core
export const os = Platform.OS
export const dynamicOS = dynamic.OS
export const preferred = Platform.select({ ${desktop}: '${desktop}-ok', ios: 'ios-no', android: 'android-no' })
export const fallback = Platform.select({ ios: 'ios-ok', android: 'android-no' })
export const dynamicFallback = dynamic.select({ ios: 'ios-ok', android: 'android-no' })
`

describe('inlineDesktopPlatform', () => {
  test('inlines Windows, preferring windows values and falling back to ios', async () => {
    const { code, value } = await bundle('windows', 'ios', source('windows'))
    expect(value).toEqual({
      os: 'windows',
      dynamicOS: 'windows',
      preferred: 'windows-ok',
      fallback: 'ios-ok',
      dynamicFallback: 'ios-ok',
    })
    // Only the dynamic call keeps its values.
    expect(code).not.toContain('ios-no')
    expect(code.split('android-no').length - 1).toBe(1)
  })

  test('inlines Platform only from nitro-ui-core and its own desktop package', async () => {
    const { code, value } = await bundle('windows', 'ios', `import { Platform } from 'nitro-ui-macos'
export const os = Platform.OS
`)
    // The runtime Platform module still answers windows, but the other desktop package's import isn't inlined.
    expect(value).toEqual({ os: 'windows' })
    expect(code).toContain('.OS')
  })

  test('leaves android bundles alone', async () => {
    const { value } = await bundle('windows', 'android', source('windows'))
    expect(value).toMatchObject({ os: 'android', dynamicOS: 'ios', fallback: 'android-no' })
  })

  test('inlines ios in a module listed as an iOS module', async () => {
    const { value } = await bundle('windows', 'ios', source('windows'), [/[\\/]entry\.ts$/])
    // Only what is inlined reads as iOS. The runtime Platform module still answers windows.
    expect(value).toEqual({
      os: 'ios',
      dynamicOS: 'windows',
      preferred: 'ios-no',
      fallback: 'ios-ok',
      dynamicFallback: 'ios-ok',
    })
  })

  test('inlines the desktop platform in modules that are not listed', async () => {
    const { value } = await bundle('windows', 'ios', source('windows'), [/[\\/]other\.ts$/])
    expect(value).toMatchObject({ os: 'windows', preferred: 'windows-ok' })
  })

  test('leaves a listed module alone in an android bundle', async () => {
    const { value } = await bundle('windows', 'android', source('windows'), [/[\\/]entry\.ts$/])
    expect(value).toMatchObject({ os: 'android', fallback: 'android-no' })
  })
})
