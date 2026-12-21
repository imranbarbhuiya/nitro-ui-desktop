import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { CommandFailedError } from '#tooling/run'
import { SUPPORTED_NITRO_UI_VERSION } from '#tooling/versions'
import { appNameIssue, createWindowsApp, packageSpecFor } from '../src/create'

let directory: string
let originalCwd: string
let commands: { command: string[]; cwd: string }[]

/** Stands in for the two commands create runs: create-nitro-ui writes a package.json, as the real one does. */
async function fakeRun(command: string[], options: { cwd: string }): Promise<void> {
  commands.push({ command: command, cwd: options.cwd })
  if (command[1] === 'x') {
    const target = command[3]!
    await mkdir(target, { recursive: true })
    await writeFile(join(target, 'package.json'), '{"name":"scaffold","dependencies":{"react":"19.3.0"}}\n')
  }
}

/** A command that ran and failed, as `bun x` does offline or create-nitro-ui does for a folder that is not empty. */
function failing(step: 'x' | 'install') {
  return async (command: string[], options: { cwd: string }): Promise<void> => {
    if (command[1] === step) throw new CommandFailedError(command, 1)
    await fakeRun(command, options)
  }
}

beforeEach(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), 'nitro-windows-create-')))
  originalCwd = process.cwd()
  commands = []
  process.chdir(directory)
})

afterEach(async () => {
  process.chdir(originalCwd)
  await rm(directory, { recursive: true, force: true })
})

async function quietly<T>(action: () => Promise<T>): Promise<{ result: T; printed: string }> {
  const log = spyOn(console, 'log').mockImplementation(() => {})
  try {
    const result = await action()
    return { result: result, printed: log.mock.calls.map((call) => call.join(' ')).join('\n') }
  } finally {
    log.mockRestore()
  }
}

describe('create', () => {
  test('scaffolds with the supported create-nitro-ui, adds nitro-ui-windows, and runs init', async () => {
    const { printed } = await quietly(() => createWindowsApp({ destination: 'MyApp', noInstall: true, run: fakeRun }))
    const app = join(directory, 'MyApp')
    expect(commands).toEqual([{ command: ['bun', 'x', `create-nitro-ui@${SUPPORTED_NITRO_UI_VERSION}`, app, '--no-install'], cwd: directory }])

    const { version } = JSON.parse(await readFile(join(import.meta.dir, '../package.json'), 'utf8')) as { version: string }
    const manifest = JSON.parse(await readFile(join(app, 'package.json'), 'utf8')) as { dependencies: Record<string, string>; scripts: Record<string, string> }
    expect(manifest.dependencies).toEqual({ 'react': '19.3.0', 'nitro-ui-windows': version })
    expect(manifest.scripts).toMatchObject({ 'windows': 'nitro-ui-windows run', 'windows:start': 'nitro-ui-windows start' })
    const config = JSON.parse(await readFile(join(app, 'windows/config.json'), 'utf8')) as { name: string; displayName: string; appId: string }
    expect(config).toMatchObject({ name: 'MyApp', displayName: 'MyApp', appId: 'com.example.myapp' })
    expect(await readFile(join(app, '.gitignore'), 'utf8')).toContain('windows/build/')

    expect(printed).toContain('Created:\n  - windows/config.json\n  - windows/app.manifest')
    // create says what to run next; init's own next step would come before the install.
    expect(printed).not.toContain('Next:')
    expect(printed).toContain('Created MyApp with Windows support.\n\n  cd MyApp\n  bun install\n  bunx nitro-ui-windows doctor')
    expect(printed).toContain('bun run windows:start')
  })

  test('takes the app name from the last segment of a path', async () => {
    await quietly(() => createWindowsApp({ destination: join('apps', 'Notes2'), noInstall: true, run: fakeRun }))
    const config = JSON.parse(await readFile(join(directory, 'apps/Notes2/windows/config.json'), 'utf8')) as { name: string }
    expect(config.name).toBe('Notes2')
    expect(commands[0]!.command[3]).toBe(join(directory, 'apps', 'Notes2'))
  })

  test('--package overrides the nitro-ui-windows dependency', async () => {
    const tarball = join(directory, 'nitro-ui-windows.tgz')
    await quietly(() => createWindowsApp({ destination: 'Other', noInstall: true, windowsPackageSpec: tarball, run: fakeRun }))
    const manifest = JSON.parse(await readFile(join(directory, 'Other/package.json'), 'utf8')) as { dependencies: Record<string, string> }
    expect(manifest.dependencies['nitro-ui-windows']).toBe(tarball)
  })

  test('--package takes a relative tarball or folder path from where create runs', async () => {
    await quietly(() => createWindowsApp({ destination: 'Rel', noInstall: true, windowsPackageSpec: 'nitro-ui-windows-1.0.0.tgz', run: fakeRun }))
    const manifest = JSON.parse(await readFile(join(directory, 'Rel/package.json'), 'utf8')) as { dependencies: Record<string, string> }
    expect(manifest.dependencies['nitro-ui-windows']).toBe(join(directory, 'nitro-ui-windows-1.0.0.tgz'))

    const cwd = join(directory, 'here')
    expect(packageSpecFor('./checkout', cwd)).toBe(join(cwd, 'checkout'))
    expect(packageSpecFor('../dist/nitro-ui-windows.tgz', cwd)).toBe(join(directory, 'dist', 'nitro-ui-windows.tgz'))
    expect(packageSpecFor('..\\dist\\nitro-ui-windows.tgz', cwd)).toBe(resolve(cwd, '..\\dist\\nitro-ui-windows.tgz'))
    // Versions, ranges, tags, URLs and absolute paths stay as given.
    for (const spec of ['0.0.12', '^0.0.12', 'beta', 'https://example.com/nitro-ui-windows.tgz', 'file:../x.tgz', 'github:owner/repo', join(directory, 'x.tgz')]) {
      expect(packageSpecFor(spec, cwd)).toBe(spec)
    }
  })

  test('installs in the new app unless --no-install', async () => {
    // The install fails here (no network), as it would offline after create-nitro-ui came from the cache.
    await expect(quietly(() => createWindowsApp({ destination: 'MyApp', noInstall: false, run: failing('install') }))).rejects.toThrow(
      'bun exited with status 1: bun install',
    )
    expect(commands.map((entry) => entry.command[1])).toEqual(['x'])
    // The app is there, initialized, for `bun install` once the network is back.
    expect((await readdir(join(directory, 'MyApp/windows'))).sort()).toEqual(['app.manifest', 'config.json'])
  })

  test('rejects a name that is not letters and digits before scaffolding anything', async () => {
    for (const name of ['my-app', '1App', 'My App', 'Café']) {
      await expect(createWindowsApp({ destination: name, noInstall: true, run: fakeRun })).rejects.toThrow(
        `Cannot create an app named "${name}". Use a name containing only letters and numbers, starting with a letter.`,
      )
    }
    expect(commands).toEqual([])
    expect(await readdir(directory)).toEqual([])
  })

  test('rejects a Windows device name before scaffolding anything', async () => {
    for (const name of ['CON', 'nul', 'Com1', 'LPT9']) {
      await expect(createWindowsApp({ destination: name, noInstall: true, run: fakeRun })).rejects.toThrow(
        `Cannot create an app named "${name}". The name "${name}" is a reserved Windows device name.`,
      )
    }
    expect(commands).toEqual([])
    expect(appNameIssue('Console')).toBeUndefined()
    expect(appNameIssue('Com10')).toBeUndefined()
  })

  test('stops when create-nitro-ui fails, leaving an existing folder as it was', async () => {
    // create-nitro-ui refuses a folder that is not empty ("<dir> must be empty.") and exits 1; so does `bun x` offline.
    const existing = join(directory, 'MyApp')
    await mkdir(existing)
    await writeFile(join(existing, 'package.json'), '{"name":"mine"}\n')
    await expect(createWindowsApp({ destination: 'MyApp', noInstall: false, run: failing('x') })).rejects.toThrow(
      `bun exited with status 1: bun x create-nitro-ui@${SUPPORTED_NITRO_UI_VERSION} ${existing} --no-install`,
    )
    expect(await readdir(existing)).toEqual(['package.json'])
    expect(await readFile(join(existing, 'package.json'), 'utf8')).toBe('{"name":"mine"}\n')
    expect(commands).toEqual([])
  })
})
