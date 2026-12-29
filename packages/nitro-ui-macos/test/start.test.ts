import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { runCapture } from '#tooling/run'
import { SUPPORTED_NITRO_UI_VERSION } from '#tooling/versions'

const binPath = resolve(import.meta.dir, '../src/bin.js')

describe('start', () => {
  let root: string
  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'nitro-macos-start-')))
    await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'start-app' }))
  })
  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  /** Runs `start` in the app with `devServer` as the source of NitroUI's dev server. */
  async function start(devServer: string, args: string[], env: Record<string, string> = {}) {
    const bundler = join(root, 'node_modules/nitro-ui-bundler')
    await mkdir(join(bundler, 'src'), { recursive: true })
    await writeFile(join(bundler, 'package.json'), JSON.stringify({ name: 'nitro-ui-bundler', version: SUPPORTED_NITRO_UI_VERSION }))
    await writeFile(join(bundler, 'src/dev.ts'), devServer)
    return await runCapture([process.execPath, binPath, 'start', '--root', root, ...args], { cwd: root, env: { ...process.env, ...env } })
  }

  function freePort(): number {
    const probe = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
    const port = probe.port
    probe.stop(true)
    return port
  }

  test('gives the dev server the port it checked, however NITRO_DEV_SERVER_URL names it', async () => {
    const port = freePort()
    const result = await start('console.log(`serving ${process.env.NITRO_DEV_SERVER_URL}`)', [], { NITRO_DEV_SERVER_URL: `https://127.0.0.1:${port}/app` })
    expect(result.stderr).toBe('')
    expect(result.stdout).toContain(`serving http://localhost:${port}\n`)
  }, 30_000)

  test('refuses a port held only on ::1, where localhost goes first', async () => {
    const other = Bun.listen({ hostname: '::1', port: 0, socket: { data() {} } })
    try {
      const result = await start("console.log('serving')", ['--port', String(other.port)])
      expect(result.stderr).toContain(`Port ${other.port} is already in use`)
      expect(result.stdout).not.toContain('serving')
    } finally {
      other.stop(true)
    }
  }, 30_000)

  test("stops the dev server when it can't record it", async () => {
    // A file where the record's directory goes.
    await writeFile(join(root, '.nitro'), '')
    const result = await start("await Bun.sleep(4000); console.log('still serving')", ['--port', String(freePort())])
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain(`Can't record the dev server in ${join('.nitro/macos/dev-server.json')}`)
    expect(result.stdout).not.toContain('still serving')
  }, 30_000)

  test('run takes an empty NITRO_DEV_SERVER_URL as unset', async () => {
    const result = await runCapture([process.execPath, binPath, 'run', '--skip-build', '--root', root], { cwd: root, env: { ...process.env, NITRO_DEV_SERVER_URL: '' } })
    expect(result.exitCode).toBe(1)
    // Whether or not something serves on 8081 here, the address itself is fine.
    expect(result.stderr).not.toContain('Invalid dev server URL')
  }, 30_000)
})
