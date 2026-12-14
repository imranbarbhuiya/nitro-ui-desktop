import { afterAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ScopeTracker, walk } from 'oxc-walker'
import { rolldown } from 'rolldown'
import { parseAst } from 'rolldown/parseAst'
import type { ESTree } from 'rolldown/utils'
import { packageDirectory } from '#tooling/packageDirectory'
import { inlinePlatform, iosModules } from '../src/inlinePlatform'
import { packageRoot } from '../src/packageDirectory'

const directories: string[] = []

afterAll(async () => {
  await Promise.all(directories.map((directory) => rm(directory, { recursive: true, force: true })))
})

/**
 * Where a module reads `Platform` (imported from `nitro-ui-core` or `nitro-ui-windows`, under any name) and where it
 * uses `disposesImageViews`. Each entry names the use and the method or variable it is in, so a new read or a new use
 * shows up as a new entry.
 */
function platformUses(source: string): { platform: string[]; disposesImageViews: string[] } {
  const program = parseAst(source, { lang: 'ts' })
  const names = new Set<string>()
  for (const statement of program.body) {
    if (statement.type !== 'ImportDeclaration' || statement.importKind === 'type') continue
    if (statement.source.value !== 'nitro-ui-core' && statement.source.value !== 'nitro-ui-windows') continue
    for (const specifier of statement.specifiers) {
      if (specifier.type === 'ImportNamespaceSpecifier') names.add(`${specifier.local.name}.*`)
      else if (specifier.type === 'ImportSpecifier' && specifier.imported.type === 'Identifier' && specifier.imported.name === 'Platform') {
        names.add(specifier.local.name)
      }
    }
  }
  const platform: string[] = []
  const disposesImageViews: string[] = []
  const within: string[] = []
  const named = (node: ESTree.Node): string | undefined => {
    if ((node.type === 'Property' || node.type === 'MethodDefinition') && node.key.type === 'Identifier') return node.key.name
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') return node.id.name
    if (node.type === 'FunctionDeclaration' && node.id !== null) return node.id.name
    return undefined
  }
  const scopes = new ScopeTracker()
  walk(program, {
    scopeTracker: scopes,
    enter(node, parent) {
      const name = named(node)
      if (name !== undefined) within.push(name)
      if (node.type !== 'Identifier' || parent === null) return
      const place = within.at(-1) ?? '(module)'
      const imported = scopes.getDeclaration(node.name)?.type === 'Import'
      if (imported && (names.has(node.name) || names.has(`${node.name}.*`))) {
        if (parent.type === 'ImportSpecifier' || parent.type === 'ImportNamespaceSpecifier') return
        const read =
          parent.type === 'MemberExpression' && parent.object === node && parent.property.type === 'Identifier' && !parent.computed
            ? `${names.has(node.name) ? 'Platform' : `${node.name}.*`}.${parent.property.name}`
            : `Platform in a ${parent.type}`
        platform.push(`${read} in ${place}`)
      }
      if (node.name === 'disposesImageViews' && !(parent.type === 'VariableDeclarator' && parent.id === node)) {
        disposesImageViews.push(place)
      }
    },
    leave(node) {
      if (named(node) !== undefined) within.pop()
    },
  })
  return { platform: platform, disposesImageViews: disposesImageViews }
}

describe('inlinePlatform (Windows)', () => {
  const hostConfig = join(packageDirectory('nitro-ui-renderer', [packageRoot()]), 'src/NitroRendererHostConfig.ts')

  test('the reconciler host config is the module that reads Platform as iOS', () => {
    expect(iosModules.some((pattern) => pattern.test(hostConfig))).toBe(true)
  })

  // `Platform` reads as iOS in the whole module, so every read there, and every use of what it turns on, has to be
  // checked against the Windows renderer: the image views' dispose (HybridImageView::dispose) is.
  test('the host config reads Platform only to dispose deleted Image views', async () => {
    expect(platformUses(await readFile(hostConfig, 'utf8'))).toEqual({
      platform: ['Platform.OS in disposesImageViews'],
      disposesImageViews: ['createInstance', 'detachDeletedInstance'],
    })
  })

  test('the guard sees an aliased import, a destructured Platform and a new use of disposesImageViews', () => {
    const uses = platformUses(`import { Platform as Where } from 'nitro-ui-core'
import * as Core from 'nitro-ui-windows'
const disposesImageViews = Where.OS === 'ios'
const { OS } = Where
const picked = Where.select({ ios: 1, android: 2 })
const viaNamespace = Core.Platform.OS
export const config = {
  createInstance() { return disposesImageViews },
  commitUpdate() { if (disposesImageViews) return OS },
}
`)
    expect(uses).toEqual({
      platform: [
        'Platform.OS in disposesImageViews',
        'Platform in a VariableDeclarator in (module)',
        'Platform.select in picked',
        'Core.*.Platform in viaNamespace',
      ],
      disposesImageViews: ['createInstance', 'commitUpdate'],
    })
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
