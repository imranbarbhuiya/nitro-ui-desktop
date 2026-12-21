import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SUPPORTED_NITRO_UI_VERSION } from '#tooling/versions'
import { openCreateSandbox, printedBy, type CreateSandbox } from '../../desktop-tooling/test/createSandbox'
import { version } from '../package.json'
import { createWindowsApp, type CreateOptions } from '../src/create'

let sandbox: CreateSandbox

beforeEach(async () => {
  sandbox = await openCreateSandbox()
})

afterEach(async () => {
  await sandbox.close()
})

/** Runs create in the sandbox and returns what it printed. */
function create(options: Partial<CreateOptions> & { destination: string }): Promise<string> {
  return printedBy(() => createWindowsApp({ noInstall: false, run: sandbox.run, prepare: sandbox.prepare, arch: 'x64', ...options }))
}

const scaffold = (app: string) => ['bun', 'x', `create-nitro-ui@${SUPPORTED_NITRO_UI_VERSION}`, app, '--no-install']

const doctorAndStart =
  '  bunx nitro-ui-windows doctor   # check the Windows build toolchain\n' +
  '  bun run windows:start          # start the dev server, then press d to build and launch the Windows app\n'

describe('create', () => {
  test('scaffolds, installs in the new app, then prepares it without the toolchain', async () => {
    const printed = await create({ destination: 'MyApp' })
    const app = join(sandbox.directory, 'MyApp')
    expect(sandbox.steps).toEqual([
      { command: scaffold(app), cwd: sandbox.directory, verbose: false, quiet: true },
      { command: ['bun', 'install'], cwd: app, verbose: false },
      { prepare: app, options: { skipToolchain: true, verbose: false } },
    ])
    expect(printed).toEndWith(`\nCreated MyApp with Windows support.\n\n  cd MyApp\n${doctorAndStart}`)
  })

  test('installs with --cpu=* on an ARM64 PC, so the x64-only Hermes compilers are installed', async () => {
    await create({ destination: 'MyApp', arch: 'arm64' })
    const app = join(sandbox.directory, 'MyApp')
    expect(sandbox.steps[1]).toEqual({ command: ['bun', 'install', '--cpu=*'], cwd: app, verbose: false })
  })

  test('on an ARM64 PC, --no-install says to install with --cpu="*"', async () => {
    const printed = await create({ destination: 'MyApp', noInstall: true, arch: 'arm64' })
    expect(printed).toContain('\n  bun install --cpu="*"\n')
  })

  test('--no-install stops after init, and says to install', async () => {
    const printed = await create({ destination: 'MyApp', noInstall: true })
    const app = join(sandbox.directory, 'MyApp')
    expect(sandbox.steps).toEqual([{ command: scaffold(app), cwd: sandbox.directory, verbose: false, quiet: true }])
    expect(printed).toEndWith(`\nCreated MyApp with Windows support.\n\n  cd MyApp\n  bun install\n${doctorAndStart}`)
  })

  test('adds nitro-ui-windows and what init adds', async () => {
    const printed = await create({ destination: 'MyApp', noInstall: true })
    const app = join(sandbox.directory, 'MyApp')
    expect(await sandbox.dependencies('MyApp')).toEqual({ 'react': '19.3.0', 'nitro-ui-windows': version })
    const { scripts } = JSON.parse(await readFile(join(app, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
    expect(scripts).toMatchObject({ 'windows': 'nitro-ui-windows run', 'windows:start': 'nitro-ui-windows start' })
    const config = JSON.parse(await readFile(join(app, 'windows/config.json'), 'utf8')) as Record<string, unknown>
    expect(config).toMatchObject({ name: 'MyApp', displayName: 'MyApp', appId: 'com.example.myapp' })
    expect(await readFile(join(app, '.gitignore'), 'utf8')).toContain('windows/build/')

    expect(printed).toContain('Created:\n  - windows/config.json\n  - windows/app.manifest')
    // create says what to run next; init's own next step would come before the install.
    expect(printed).not.toContain('Next:')
  })

  test('--verbose reaches every step', async () => {
    await create({ destination: 'MyApp', verbose: true })
    expect(sandbox.steps).toMatchObject([{ verbose: true }, { verbose: true }, { options: { verbose: true } }])
  })

  test('takes the app name from the last segment of a path, and quotes the path to go to', async () => {
    const printed = await create({ destination: 'My Apps/Notes2', noInstall: true })
    const app = join(sandbox.directory, 'My Apps', 'Notes2')
    const config = JSON.parse(await readFile(join(app, 'windows/config.json'), 'utf8')) as { name: string }
    expect(config.name).toBe('Notes2')
    expect(sandbox.steps).toMatchObject([{ command: scaffold(app) }])
    expect(printed).toContain('\n  cd "My Apps/Notes2"\n')
  })

  test('--package sets the nitro-ui-windows dependency, with a relative path taken from where create runs', async () => {
    const tarball = join(sandbox.directory, 'nitro-ui-windows.tgz')
    await writeFile(tarball, '')
    const cases: [string, string][] = [
      ['1.2.3', '1.2.3'],
      [tarball, tarball],
      ['nitro-ui-windows.tgz', tarball],
      ['file:./nitro-ui-windows.tgz', tarball],
    ]
    for (const [index, [packageSpec, expected]] of cases.entries()) {
      await create({ destination: `App${index}`, noInstall: true, packageSpec: packageSpec })
      expect((await sandbox.dependencies(`App${index}`))['nitro-ui-windows']).toBe(expected)
    }
  })

  test('rejects a --package path that does not exist before scaffolding anything', async () => {
    await expect(create({ destination: 'Missing', packageSpec: 'file:./nowhere.tgz' })).rejects.toThrow(
      `Cannot find --package file:./nowhere.tgz: nothing at ${join(sandbox.directory, 'nowhere.tgz')}.`,
    )
    expect(sandbox.steps).toEqual([])
    expect(await readdir(sandbox.directory)).toEqual([])
  })

  test('rejects a name that is not letters and digits before scaffolding anything', async () => {
    for (const name of ['my-app', '1App', 'My App', 'Café']) {
      await expect(create({ destination: name })).rejects.toThrow(
        `Cannot create an app named "${name}". Use a name containing only letters and numbers, starting with a letter.`,
      )
    }
    expect(sandbox.steps).toEqual([])
    expect(await readdir(sandbox.directory)).toEqual([])
  })

  test('rejects a Windows device name before scaffolding anything', async () => {
    for (const name of ['CON', 'nul', 'Com1', 'LPT9']) {
      await expect(create({ destination: name })).rejects.toThrow(
        `Cannot create an app named "${name}". The name "${name}" is a reserved Windows device name.`,
      )
    }
    expect(sandbox.steps).toEqual([])
    // Only the whole name is reserved.
    for (const name of ['Console', 'Com10']) await create({ destination: name, noInstall: true })
  })

  test('stops when create-nitro-ui fails, leaving an existing folder as it was', async () => {
    // create-nitro-ui refuses a folder that is not empty ("<dir> must be empty.") and exits 1; so does `bun x` offline.
    const existing = join(sandbox.directory, 'MyApp')
    await mkdir(existing)
    await writeFile(join(existing, 'package.json'), '{"name":"mine"}\n')
    await expect(create({ destination: 'MyApp', run: sandbox.failing('x') })).rejects.toThrow(
      `bun exited with status 1: ${scaffold(existing).join(' ')}`,
    )
    expect(await readdir(existing)).toEqual(['package.json'])
    expect(await readFile(join(existing, 'package.json'), 'utf8')).toBe('{"name":"mine"}\n')
    expect(sandbox.steps).toEqual([])
  })

  test('says where the app is when the install or prepare fails', async () => {
    const app = join(sandbox.directory, 'MyApp')
    await expect(create({ destination: 'MyApp', run: sandbox.failing('install') })).rejects.toThrow(
      `bun exited with status 1: bun install\n\nThe app is in ${app}; run \`bun install\` there once the problem is fixed.`,
    )
    // Initialized, and not prepared without its dependencies.
    expect((await readdir(join(app, 'windows'))).sort()).toEqual(['app.manifest', 'config.json'])
    expect(sandbox.steps).toHaveLength(1)

    const prepare = () => Promise.reject(new Error('Unsupported nitro-core.'))
    await expect(create({ destination: 'Other', prepare: prepare })).rejects.toThrow(
      `Unsupported nitro-core.\n\nThe app is in ${join(sandbox.directory, 'Other')}; run \`bunx nitro-ui-windows prepare\` there once the problem is fixed.`,
    )
  })
})
