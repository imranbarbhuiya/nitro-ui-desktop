import { describe, expect, test } from 'bun:test'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { runCapture } from '#tooling/run'
import { assertDevServerReachable, buildLaunchArgs } from '../src/runApp'
import { assertPortAvailable } from '../src/start'
import { notMacOS } from './macosOnly'

const binPath = resolve(import.meta.dir, '../src/bin.js')

describe('CLI error diagnostics (A9)', () => {
  test('missing macos/ folder exits non-zero with one clear message', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nitro-macos-missing-'))
    try {
      await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'empty-app' }))
      const result = await runCapture([process.execPath, binPath, 'prepare', '--root', dir], { cwd: dir })
      expect(result.exitCode).not.toBe(0)
      expect(result.stderr.trim()).toContain('Run `nitro-ui-macos init` first')
      expect(result.stderr.trim().split('\n')).toHaveLength(1)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test.skipIf(notMacOS)('wrong Xcode / unsupported Swift version exits non-zero with one clear message', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nitro-macos-badswift-'))
    try {
      await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'bad-swift-app' }))
      const fakeSwift = join(dir, 'swift')
      await writeFile(fakeSwift, '#!/bin/sh\necho "Apple Swift version 6.2.0 (swiftlang-6.2.0)"\n')
      await chmod(fakeSwift, 0o755)
      const result = await runCapture([process.execPath, binPath, 'build', '--root', dir], {
        cwd: dir,
        env: { ...process.env, PATH: `${dir}:${process.env.PATH ?? ''}` },
      })
      expect(result.exitCode).not.toBe(0)
      expect(result.stderr.trim()).toContain('Found Swift 6.2.0, but NitroUI requires Swift 6.4+')
      expect(result.stderr.trim().split('\n')).toHaveLength(1)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
    // The real `xcrun --show-sdk-version` runs first and takes about 4 s on a cold CI runner.
  }, 30_000)

  test('port already in use gives one clear message and non-zero exit', async () => {
    const blocker = Bun.listen({
      hostname: '127.0.0.1',
      port: 0,
      socket: { data() {} },
    })
    try {
      const busyPort = blocker.port
      await expect(assertPortAvailable(busyPort)).rejects.toThrow(`Port ${busyPort} is already in use`)

      const dir = await mkdtemp(join(tmpdir(), 'nitro-macos-busyport-'))
      try {
        await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'busy-port-app' }))
        const result = await runCapture(
          [process.execPath, binPath, 'start', '--root', dir, '--port', String(busyPort)],
          { cwd: dir },
        )
        expect(result.exitCode).not.toBe(0)
        expect(result.stderr.trim()).toContain(`Port ${busyPort} is already in use`)
        expect(result.stderr.trim().split('\n')).toHaveLength(1)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    } finally {
      blocker.stop(true)
    }
  })

  test('dev server not running gives one clear message and non-zero exit', async () => {
    const probe = Bun.listen({
      hostname: '127.0.0.1',
      port: 0,
      socket: { data() {} },
    })
    const closedPort = probe.port
    probe.stop(true)

    const url = `http://127.0.0.1:${closedPort}`
    await expect(assertDevServerReachable(url)).rejects.toThrow(`Dev server is not running at ${url}`)

    const dir = await mkdtemp(join(tmpdir(), 'nitro-macos-nodev-'))
    try {
      await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'no-dev-app' }))
      const result = await runCapture(
        [process.execPath, binPath, 'run', '--root', dir, '--server', url],
        { cwd: dir },
      )
      expect(result.exitCode).not.toBe(0)
      expect(result.stderr.trim()).toContain(`Dev server is not running at ${url}`)
      expect(result.stderr.trim().split('\n')).toHaveLength(1)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('buildLaunchArgs forwards dev server flag, no-dev-server flag, and release args accurately', () => {
    expect(
      buildLaunchArgs({
        executablePath: '/App',
        release: false,
        serverURL: 'http://localhost:8081',
        appArgs: ['--flag'],
      }),
    ).toEqual(['/App', '-NitroUIDevServerURL', 'http://localhost:8081', '--flag'])

    expect(
      buildLaunchArgs({
        executablePath: '/App',
        release: false,
        noDevServer: true,
        serverURL: 'http://localhost:8081',
        appArgs: ['--flag'],
      }),
    ).toEqual(['/App', '-NitroUINoDevServer', 'YES', '--flag'])

    expect(
      buildLaunchArgs({
        executablePath: '/App',
        release: true,
        noDevServer: true,
        serverURL: 'http://localhost:8081',
      }),
    ).toEqual(['/App'])
  })
})
