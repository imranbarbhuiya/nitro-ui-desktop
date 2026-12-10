import { describe, expect, test } from 'bun:test'
import { mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { runCapture } from '#tooling/run'

const binPath = resolve(import.meta.dir, '../src/bin.js')

const cli = (args: string[], cwd = tmpdir()) => runCapture([process.execPath, binPath, ...args], { cwd: cwd })

describe('CLI options', () => {
  test('--version prints the package version', async () => {
    const { version } = JSON.parse(await readFile(resolve(import.meta.dir, '../package.json'), 'utf8')) as { version: string }
    const result = await cli(['--version'])
    expect(result.exitCode).toBe(0)
    expect(result.stdout.trim()).toBe(version)
  })

  test('rejects options and arguments the command does not take', async () => {
    const cases: [string[], string][] = [
      [['run', '--clean'], "run doesn't take --clean."],
      [['build', '--attach'], "build doesn't take --attach."],
      [['prepare', '--port', '8082'], "prepare doesn't take --port."],
      [['create', 'App', '--root', '.'], "create doesn't take --root."],
      [['build', 'extra'], 'Unexpected argument for build: extra'],
      [['prepare', '--', '--flag'], 'Only run takes app arguments after --.'],
    ]
    for (const [args, message] of cases) {
      const result = await cli(args)
      expect(result.exitCode).toBe(1)
      expect(result.stderr).toStartWith(message)
    }
  })

  test('package --output needs a disk image', async () => {
    const result = await cli(['package', '--no-dmg', '--output', 'App.dmg'])
    expect(result.exitCode).toBe(1)
    expect(result.stderr.trim()).toBe("--output names the .dmg, so it can't be used with --no-dmg.")
  })

  test('an invalid --server URL names the URL and an example', async () => {
    const result = await cli(['run', '--server', 'localhost:8081'])
    expect(result.exitCode).toBe(1)
    expect(result.stderr.trim()).toBe('Invalid dev server URL "localhost:8081". Pass an http URL such as --server http://localhost:8081.')
  })

  test('--root resolves symlinks and reports a missing directory', async () => {
    const real = await realpath(await mkdtemp(join(tmpdir(), 'nitro-macos-root-')))
    const link = `${real}-link`
    try {
      await writeFile(join(real, 'package.json'), JSON.stringify({ name: 'root-app' }))
      await symlink(real, link)
      const viaLink = await cli(['prepare', '--root', link])
      expect(viaLink.stderr).toContain(`Missing ${join(real, 'macos/config.json')}`)

      const missing = await cli(['prepare', '--root', join(real, 'missing')])
      expect(missing.stderr.trim()).toBe(`Directory not found: ${join(real, 'missing')}`)
    } finally {
      await rm(link, { force: true })
      await rm(real, { recursive: true, force: true })
    }
  })
})
