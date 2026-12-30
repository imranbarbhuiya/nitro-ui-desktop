import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEBUG_MODULES, discoverModules } from '../src/modules'
import { resolutionRoots } from '../src/packageDirectory'

// The workspace's Windows example, whose installed packages include NitroUI's dev tools.
const root = join(import.meta.dir, '..', '..', '..', 'apps', 'windows-example')

async function discover(appRoot = root, include: string[] = [], exclude: string[] = []) {
  return discoverModules({ root: appRoot, searchRoots: resolutionRoots(root), modulePatterns: [], include: include, exclude: exclude })
}

describe('discoverModules', () => {
  test('links the desktop dependency exactly once using the desktop config', async () => {
    const { modules } = await discover()
    const desktop = modules.filter((module) => module.packageName === 'nitro-ui-desktop')
    expect(desktop).toHaveLength(1)
    expect(desktop[0]).toMatchObject({ lib: 'NitroDesktop', namespace: 'desktop', framework: false })
    expect(desktop[0]?.debugOnly).not.toBe(true)
  })

  test('does not link or check an undeclared or excluded desktop package, and checks the Windows peer when included', async () => {
    const app = await mkdtemp(join(tmpdir(), 'windows-desktop-'))
    try {
      const name = 'nitro-ui-desktop'
      const directory = join(app, 'node_modules', name)
      await mkdir(directory, { recursive: true })
      await writeFile(join(app, 'package.json'), '{}')
      await writeFile(join(directory, 'package.json'), JSON.stringify({
        name: name, version: '1.0.0', peerDependencies: { 'nitro-ui-windows': '9.9.9', 'nitro-ui-macos': '2.0.0' },
      }))
      await writeFile(join(directory, 'nitro-macos.json'), JSON.stringify({
        environment: 'bare', cxxNamespace: ['desktop'], apple: { moduleName: 'NitroDesktop' },
      }))

      expect((await discover(app)).modules.some((module) => module.packageName === name)).toBe(false)
      await expect(discover(app, [name])).rejects.toThrow('bun add nitro-ui-windows@9.9.9 nitro-ui-desktop@9.9.9')

      await writeFile(join(app, 'package.json'), JSON.stringify({ dependencies: { [name]: '1.0.0' } }))
      const excluded = await discover(app, [], [name])
      expect(excluded.skipped).toContainEqual({ packageName: name, reason: 'listed in nativeModules.exclude' })
      expect(excluded.modules.some((module) => module.packageName === name)).toBe(false)
      await expect(discover(app)).rejects.toThrow('needs nitro-ui-windows 9.9.9')
    } finally {
      await rm(app, { recursive: true, force: true })
    }
  })

  test('links the view trees widgets draw before nitro-ui-widgets, though the app does not depend on them', async () => {
    const app = await mkdtemp(join(tmpdir(), 'windows-widgets-'))
    try {
      await writeFile(join(app, 'package.json'), JSON.stringify({ dependencies: { 'nitro-ui-widgets': '0.8.0' } }))
      for (const [name, moduleName] of [['nitro-ui-widgets', 'NitroWidgets'], ['nitro-ui-swiftui', 'NitroUISwiftUI']] as const) {
        const directory = join(app, 'node_modules', name)
        await mkdir(directory, { recursive: true })
        await writeFile(join(directory, 'package.json'), JSON.stringify({ name: name, version: '0.8.0' }))
        await writeFile(join(directory, 'nitro.json'), JSON.stringify({ environment: 'bare', cxxNamespace: ['widgets'], apple: { moduleName: moduleName } }))
      }
      const { modules, skipped } = await discover(app)
      expect(modules.filter((module) => module.framework === false).map((module) => module.lib)).toEqual(['NitroUISwiftUI', 'NitroWidgets'])
      expect(skipped).toEqual([])
    } finally {
      await rm(app, { recursive: true, force: true })
    }
  })

  test('says when an included package has no nitro.json, also when the app depends on it', async () => {
    const app = await mkdtemp(join(tmpdir(), 'windows-include-'))
    try {
      const directory = join(app, 'node_modules', 'plain')
      await mkdir(directory, { recursive: true })
      await writeFile(join(directory, 'package.json'), JSON.stringify({ name: 'plain', version: '1.0.0' }))
      await writeFile(join(app, 'package.json'), JSON.stringify({ dependencies: { plain: '1.0.0' } }))
      expect((await discover(app)).modules.some((module) => module.packageName === 'plain')).toBe(false)
      await expect(discover(app, ['plain'])).rejects.toThrow('nativeModules.include lists "plain", which has no nitro.json')
    } finally {
      await rm(app, { recursive: true, force: true })
    }
  })

  test('adds the dev tools once, as a Debug-only framework module before the app modules', async () => {
    const { modules } = await discover()
    const dev = modules.filter((module) => module.packageName === 'nitro-ui-dev')
    expect(dev).toHaveLength(1)
    expect(dev[0]).toMatchObject({ lib: 'NitroUIDev', namespace: 'dev', framework: true, debugOnly: true })
    expect(modules.filter((module) => module.debugOnly === true).map((module) => module.packageName)).toEqual([...DEBUG_MODULES])
    const firstAppModule = modules.findIndex((module) => !module.framework)
    expect(firstAppModule === -1 || modules.indexOf(dev[0]!) < firstAppModule).toBe(true)
  })
})
