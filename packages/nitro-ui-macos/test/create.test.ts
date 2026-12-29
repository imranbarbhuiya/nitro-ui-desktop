import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SUPPORTED_NITRO_UI_VERSION } from '#tooling/versions'
import { openCreateSandbox, printedBy, type CreateSandbox } from '../../desktop-tooling/test/createSandbox'
import { version } from '../package.json'
import { createMacOSApp, type CreateOptions } from '../src/create'

let sandbox: CreateSandbox

beforeEach(async () => {
  sandbox = await openCreateSandbox()
})

afterEach(async () => {
  await sandbox.close()
})

/** Runs create in the sandbox and returns what it printed. */
function create(options: Partial<CreateOptions> & { destination: string }): Promise<string> {
  return printedBy(() => createMacOSApp({ noInstall: false, run: sandbox.run, prepare: sandbox.prepare, ...options }))
}

const scaffold = (app: string) => ['bun', 'x', `create-nitro-ui@${SUPPORTED_NITRO_UI_VERSION}`, app, '--no-install']

const start = '  bun run macos:start   # start the dev server, then press d to build and launch the macOS app\n'

describe('create', () => {
  test('scaffolds, installs in the new app, then prepares it', async () => {
    const printed = await create({ destination: 'MyApp' })
    const app = join(sandbox.directory, 'MyApp')
    expect(sandbox.steps).toEqual([
      { command: scaffold(app), cwd: sandbox.directory, verbose: false, quiet: true },
      { command: ['bun', 'install'], cwd: app, verbose: false },
      { prepare: app },
    ])
    expect(printed).toEndWith(`\nCreated MyApp with macOS support.\n\n  cd MyApp\n${start}`)
  })

  test('--no-install stops after init, and says to install', async () => {
    const printed = await create({ destination: 'MyApp', noInstall: true })
    const app = join(sandbox.directory, 'MyApp')
    expect(sandbox.steps).toEqual([{ command: scaffold(app), cwd: sandbox.directory, verbose: false, quiet: true }])
    expect(printed).toEndWith(`\nCreated MyApp with macOS support.\n\n  cd MyApp\n  bun install\n${start}`)
  })

  test('adds nitro-ui-macos and what init adds', async () => {
    await create({ destination: 'MyApp', noInstall: true })
    const app = join(sandbox.directory, 'MyApp')
    expect(await sandbox.dependencies('MyApp')).toEqual({ 'react': '19.3.0', 'nitro-ui-macos': version })
    const { scripts } = JSON.parse(await readFile(join(app, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
    expect(scripts.macos).toBe('nitro-ui-macos run')
    const config = JSON.parse(await readFile(join(app, 'macos/config.json'), 'utf8')) as Record<string, unknown>
    expect(config).toMatchObject({ name: 'MyApp', bundleId: 'com.example.myapp' })
  })

  test('says where the app is when the install or prepare fails', async () => {
    const app = join(sandbox.directory, 'MyApp')
    await expect(create({ destination: 'MyApp', run: sandbox.failing('install') })).rejects.toThrow(
      `bun exited with status 1: bun install\n\nThe app is in ${app}; run \`bun install\` there once the problem is fixed.`,
    )
    // Initialized, and not prepared without its dependencies.
    expect(await readdir(join(app, 'macos'))).toContain('config.json')
    expect(sandbox.steps).toHaveLength(1)

    const prepare = () => Promise.reject(new Error('Unsupported nitro-core.'))
    await expect(create({ destination: 'Other', prepare: prepare })).rejects.toThrow(
      `Unsupported nitro-core.\n\nThe app is in ${join(sandbox.directory, 'Other')}; run \`bunx nitro-ui-macos prepare\` there once the problem is fixed.`,
    )
  })
})
