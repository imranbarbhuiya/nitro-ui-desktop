import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rolldown } from 'rolldown'
import type { DesktopPlatform } from '../src/inlinePlatform'
import { desktopResolveOptions } from '../src/resolveOptions'

const directories: string[] = []

afterAll(async () => {
  await Promise.all(directories.map((directory) => rm(directory, { recursive: true, force: true })))
})

/** Which of `files` an `import './Panel'` bundles for the platform. */
async function pick(desktop: DesktopPlatform, platform: 'ios' | 'android' | undefined, files: string[]): Promise<unknown> {
  const directory = await mkdtemp(join(tmpdir(), 'desktop-tooling-resolve-'))
  directories.push(directory)
  for (const file of files) await writeFile(join(directory, file), `export const picked = ${JSON.stringify(file)}\n`)
  const entry = join(directory, 'entry.ts')
  await writeFile(entry, "export { picked } from './Panel'\n")
  const build = await rolldown({ input: entry, platform: 'neutral', resolve: desktopResolveOptions(desktop, platform) })
  const generated = await build.generate({ format: 'iife', name: 'TestBundle' })
  await build.close()
  return new Function(`${generated.output[0].code}\nreturn TestBundle.picked;`)()
}

describe('desktopResolveOptions', () => {
  const all = ['Panel.tsx', 'Panel.ios.tsx', 'Panel.android.tsx', 'Panel.desktop.tsx', 'Panel.macos.tsx', 'Panel.windows.tsx']

  test('picks the most specific file: the platform, desktop, ios, then the plain one', async () => {
    expect(await pick('macos', 'ios', all)).toBe('Panel.macos.tsx')
    expect(await pick('windows', 'ios', all)).toBe('Panel.windows.tsx')
    expect(await pick('macos', 'ios', all.filter((file) => file !== 'Panel.macos.tsx'))).toBe('Panel.desktop.tsx')
    expect(await pick('windows', 'ios', ['Panel.tsx', 'Panel.ios.tsx', 'Panel.macos.tsx'])).toBe('Panel.ios.tsx')
    expect(await pick('macos', 'ios', ['Panel.tsx', 'Panel.android.tsx', 'Panel.windows.tsx'])).toBe('Panel.tsx')
  })

  test('looks at the suffix before the extension', async () => {
    expect(await pick('macos', 'ios', ['Panel.tsx', 'Panel.ios.tsx', 'Panel.macos.ts'])).toBe('Panel.macos.ts')
    expect(await pick('windows', 'ios', ['Panel.tsx', 'Panel.desktop.js'])).toBe('Panel.desktop.js')
  })

  test('leaves the desktop files out of Android bundles', async () => {
    expect(await pick('macos', 'android', all)).toBe('Panel.android.tsx')
    expect(await pick('macos', 'android', ['Panel.tsx', 'Panel.desktop.tsx', 'Panel.macos.tsx'])).toBe('Panel.tsx')
  })

  test('picks the plain file when the bundle has no platform', async () => {
    expect(await pick('macos', undefined, all)).toBe('Panel.tsx')
  })
})
