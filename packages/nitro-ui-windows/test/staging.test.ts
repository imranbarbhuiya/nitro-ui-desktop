import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dependencyDirectory, stageNodeModules } from '../src/nitrogenPass'
import { sameWindowsPath } from '../src/paths'
import { assertInsideStage, assertNotInNodeModules, directoryLinkType, linkDirectory, pruneEntries, removeStaged } from '../src/staging'
import type { WindowsModule } from '../src/modules'

let root: string
let stage: string

beforeEach(async () => {
  // A space in every directory name, as in `C:\Users\First Last\My App`.
  root = join(await realpath(await mkdtemp(join(tmpdir(), 'nitro ui windows '))), 'My App')
  stage = join(root, '.nitro', 'windows')
  await mkdir(stage, { recursive: true })
})

afterEach(async () => {
  await rm(join(root, '..'), { recursive: true, force: true })
})

async function packageDirectory(name: string, file = 'index.js'): Promise<string> {
  const directory = join(root, 'node_modules', ...name.split('/'))
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, file), `// ${name}\n`)
  return directory
}

test('directory links are junctions on Windows', () => {
  expect(directoryLinkType('win32')).toBe('junction')
  expect(directoryLinkType('darwin')).toBe('dir')
})

describe('linkDirectory', () => {
  test('creates, keeps, and replaces links', async () => {
    const first = await packageDirectory('nitro-core')
    const second = await packageDirectory('nitro-hermes')
    const link = join(stage, 'packages', 'nitro-core')

    expect(await linkDirectory(link, first, stage)).toBe('created')
    expect(await readFile(join(link, 'index.js'), 'utf8')).toBe('// nitro-core\n')
    expect(await linkDirectory(link, first, stage)).toBe('unchanged')
    expect(await linkDirectory(link, second, stage)).toBe('replaced')
    expect(await readFile(join(link, 'index.js'), 'utf8')).toBe('// nitro-hermes\n')
    // Replacing the link left the package it pointed at alone.
    expect(await readdir(first)).toEqual(['index.js'])
  })

  test('refuses links outside the stage and missing targets', async () => {
    const target = await packageDirectory('nitro-core')
    await expect(linkDirectory(join(root, 'elsewhere'), target, stage)).rejects.toThrow(/outside/)
    await expect(linkDirectory(join(stage, 'x'), join(root, 'missing'), stage)).rejects.toThrow(/does not exist/)
  })
})

describe('removeStaged and pruneEntries', () => {
  test('remove links without deleting what they point at', async () => {
    const target = await packageDirectory('nitro-core')
    const packages = join(stage, 'packages')
    await linkDirectory(join(packages, 'nitro-core'), target, stage)
    await linkDirectory(join(packages, 'stale'), target, stage)
    await mkdir(join(packages, 'stale-directory'))

    expect((await pruneEntries(packages, new Set(['nitro-core']), stage)).sort()).toEqual(['stale', 'stale-directory'])
    await removeStaged(join(packages, 'nitro-core'), stage)
    expect(await readdir(packages)).toEqual([])
    expect(await readdir(target)).toEqual(['index.js'])
  })
})

describe('stage checks', () => {
  test('reject paths that resolve outside the stage through a link', async () => {
    const target = await packageDirectory('nitro-core')
    await linkDirectory(join(stage, 'packages', 'nitro-core'), target, stage)
    await assertInsideStage(join(stage, 'codegen', 'NitroUICore'), stage)
    await expect(assertInsideStage(join(stage, 'packages', 'nitro-core', 'src'), stage)).rejects.toThrow(/outside/)
    await expect(assertInsideStage(join(root, 'src'), stage)).rejects.toThrow(/outside/)
  })

  test('refuse to write into node_modules, directly or through a link', async () => {
    const target = await packageDirectory('nitro-ui-core')
    await assertNotInNodeModules(join(stage, 'codegen'), root)
    await expect(assertNotInNodeModules(target, root)).rejects.toThrow(/node_modules/)
    await linkDirectory(join(stage, 'packages', 'nitro-ui-core'), target, stage)
    await expect(assertNotInNodeModules(join(stage, 'packages', 'nitro-ui-core'), root)).rejects.toThrow(/node_modules/)
  })
})

test("a workspace module uses its own nitro-core when installed, otherwise the app's dependencies", async () => {
  const directory = join(root, 'Modules', 'Desktop')
  const module = { directory: directory, packageName: 'nitro-ui-desktop' }
  await mkdir(directory, { recursive: true })
  await packageDirectory('nitro-core')
  expect(await dependencyDirectory(module, root)).toBe(join(root, 'node_modules'))
  await mkdir(join(directory, 'node_modules', 'nitro-core'), { recursive: true })
  expect(await dependencyDirectory(module, root)).toBe(join(directory, 'node_modules'))
})

describe('stageNodeModules', () => {
  test('links every installed package and points rewritten ones at their workspace', async () => {
    await packageDirectory('nitro-core')
    await packageDirectory('nitro-ui-renderer')
    await packageDirectory('@scope/kept')
    await packageDirectory('@scope/rewritten')
    await packageDirectory('@other/whole')
    await mkdir(join(root, 'node_modules', '.bin'), { recursive: true })
    const rendererWorkspace = join(stage, 'codegen', 'NitroUIRenderer')
    const scopedWorkspace = join(stage, 'codegen', 'Scoped')
    await mkdir(rendererWorkspace, { recursive: true })
    await mkdir(scopedWorkspace, { recursive: true })
    await writeFile(join(rendererWorkspace, 'index.js'), '// rewritten renderer\n')
    await writeFile(join(scopedWorkspace, 'index.js'), '// rewritten scoped\n')
    const module = (packageName: string) => ({ packageName: packageName }) as WindowsModule

    const staged = join(stage, 'codegen', 'NitroUINavigation', 'node_modules')
    await stageNodeModules(
      staged,
      join(root, 'node_modules'),
      [
        { module: module('nitro-ui-renderer'), workspace: rendererWorkspace },
        { module: module('@scope/rewritten'), workspace: scopedWorkspace },
      ],
      stage,
    )

    expect((await readdir(staged)).sort()).toEqual(['@other', '@scope', 'nitro-core', 'nitro-ui-renderer'])
    expect(await readFile(join(staged, 'nitro-core', 'index.js'), 'utf8')).toBe('// nitro-core\n')
    expect(await readFile(join(staged, 'nitro-ui-renderer', 'index.js'), 'utf8')).toBe('// rewritten renderer\n')
    // A scope with a rewritten package is a real directory of links; other scopes are linked whole.
    expect((await lstat(join(staged, '@scope'))).isSymbolicLink()).toBe(false)
    expect((await lstat(join(staged, '@other'))).isSymbolicLink()).toBe(true)
    expect(await readFile(join(staged, '@scope', 'kept', 'index.js'), 'utf8')).toBe('// @scope/kept\n')
    expect(await readFile(join(staged, '@scope', 'rewritten', 'index.js'), 'utf8')).toBe('// rewritten scoped\n')
  })
})

describe.skipIf(process.platform !== 'win32')('junctions', () => {
  test('are links lstat reports, readlink resolves, and rm removes without following', async () => {
    const target = await packageDirectory('nitro-core')
    const link = join(stage, 'packages', 'nitro-core')
    await linkDirectory(link, target, stage)

    expect((await lstat(link)).isSymbolicLink()).toBe(true)
    expect(sameWindowsPath(await readlink(link), target)).toBe(true)
    await rm(join(stage, 'packages'), { recursive: true, force: true })
    expect(await readdir(target)).toEqual(['index.js'])
  })

  test('replace links whose drive letter case differs only as unchanged', async () => {
    const target = await packageDirectory('nitro-core')
    const link = join(stage, 'packages', 'nitro-core')
    await linkDirectory(link, target, stage)
    const otherCase = target[0] === target[0]?.toUpperCase() ? `${target[0]?.toLowerCase()}${target.slice(1)}` : `${target[0]?.toUpperCase()}${target.slice(1)}`
    expect(await linkDirectory(link, otherCase, stage)).toBe('unchanged')
  })
})
