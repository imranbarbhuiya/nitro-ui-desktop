import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { DEBUG_MODULES, discoverModules } from '../src/modules'
import { resolutionRoots } from '../src/packageDirectory'

// The workspace's Windows example, whose installed packages include NitroUI's dev tools.
const root = join(import.meta.dir, '..', '..', '..', 'apps', 'windows-example')

async function discover() {
  return discoverModules({ root: root, searchRoots: resolutionRoots(root), modulePatterns: [], include: [], exclude: [] })
}

describe('discoverModules', () => {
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
