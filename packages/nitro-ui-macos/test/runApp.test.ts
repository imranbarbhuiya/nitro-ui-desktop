import { describe, expect, test } from 'bun:test'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { runCapture } from '#tooling/run'
import { findAppProcesses, launchEnvironment, sendSignal, stopRunningApp } from '../src/runApp'
import { notMacOS } from './macosOnly'

const binPath = resolve(import.meta.dir, '../src/bin.js')

describe('launch', () => {
  test('finds Debug and Release instances of the app and nothing else', () => {
    const debug = '/Users/me/My App/macos/build/debug/My App.app/Contents/MacOS/MyApp'
    const release = '/Users/me/My App/macos/build/release/My App.app/Contents/MacOS/MyApp'
    const ps = [
      `  101 ${debug} -NitroUIDevServerURL http://localhost:8081`,
      `  102 ${release}`,
      `  103 ${debug}Helper`,
      `  104 /usr/bin/log stream --predicate processImagePath == "${debug}"`,
      `  105 /bin/zsh`,
      '',
    ].join('\n')
    expect(findAppProcesses(ps, [debug, release])).toEqual([101, 102])
  })

  test('unbuffers the app output so it reaches the log file as it is written', () => {
    expect(launchEnvironment({ PATH: '/usr/bin' })).toEqual({ PATH: '/usr/bin', NSUnbufferedIO: 'YES' })
  })
})

describe('run flags', () => {
  const withEmptyApp = async (body: (dir: string) => Promise<void>): Promise<void> => {
    const dir = await mkdtemp(join(tmpdir(), 'nitro-macos-runflags-'))
    try {
      await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'run-flags-app' }))
      await body(dir)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }

  const closedServerURL = (): string => {
    const probe = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
    const url = `http://127.0.0.1:${probe.port}`
    probe.stop(true)
    return url
  }

  test.skipIf(notMacOS)('--build-only builds without checking for a dev server', async () => {
    await withEmptyApp(async (dir) => {
      const result = await runCapture(
        [process.execPath, binPath, 'run', '--build-only', '--root', dir, '--server', closedServerURL()],
        { cwd: dir },
      )
      expect(result.exitCode).not.toBe(0)
      expect(result.stderr).not.toContain('Dev server is not running')
      expect(result.stderr).toContain('Run `nitro-ui-macos init` first')
    })
  }, 30_000)

  test('macos is an alias for run', async () => {
    await withEmptyApp(async (dir) => {
      const url = closedServerURL()
      const result = await runCapture([process.execPath, binPath, 'macos', '--root', dir, '--server', url], { cwd: dir })
      expect(result.exitCode).not.toBe(0)
      expect(result.stderr.trim()).toBe(
        `Dev server is not running at ${url}. Start the dev server with \`nitro-ui-macos start\` (\`bun run macos:start\`), pass \`--server <url>\` if it runs elsewhere, or pass \`--no-dev-server\` to use the bundled JS.`,
      )
    })
  })

  test.skipIf(notMacOS)('--launch-only is --skip-build and conflicts with --build-only', async () => {
    await withEmptyApp(async (dir) => {
      const launchOnly = await runCapture(
        [process.execPath, binPath, 'run', '--launch-only', '--no-dev-server', '--root', dir],
        { cwd: dir },
      )
      expect(launchOnly.exitCode).not.toBe(0)
      expect(launchOnly.stderr).toContain('macos/config.json')

      const both = await runCapture([process.execPath, binPath, 'run', '--launch-only', '--build-only', '--root', dir], { cwd: dir })
      expect(both.exitCode).not.toBe(0)
      expect(both.stderr.trim()).toBe('Pass either --build-only or --skip-build, not both.')
    })
  })

  test('unknown commands use the nitro-ui wording', async () => {
    const result = await runCapture([process.execPath, binPath, 'bogus'], { cwd: tmpdir() })
    expect(result.exitCode).toBe(1)
    expect(result.stderr.trim()).toBe('Unknown command: bogus. Run `nitro-ui-macos --help` for available commands.')
  })
})

describe('replacing a running instance', () => {
  const executable = (root: string): string => join(root, 'macos/build/debug/Fake.app/Contents/MacOS/Fake')

  /** A process that `ps` lists as the app's executable, optionally ignoring SIGTERM like an app that won't quit. */
  const startFakeApp = async (root: string, ignoreTerm: boolean, path = executable(root)): Promise<Bun.Subprocess> => {
    const trap = ignoreTerm ? "trap '' TERM; " : ''
    const app = Bun.spawn(['/bin/bash', '-c', `${trap}exec -a "$0" /bin/sleep 30`, path])
    for (let attempt = 0; attempt < 50; attempt++) {
      const ps = await runCapture(['ps', '-o', 'args=', '-p', String(app.pid)], { cwd: root })
      if (ps.stdout.startsWith(path)) return app
      await Bun.sleep(20)
    }
    app.kill('SIGKILL')
    throw new Error('The fake app did not start.')
  }

  test.skipIf(notMacOS)('quits the app and its widget extension, and kills them when they ignore SIGTERM', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'nitro-macos-stop-')))
    const apps: Bun.Subprocess[] = []
    try {
      const polite = await startFakeApp(root, false)
      apps.push(polite)
      await stopRunningApp(root, { name: 'Fake', product: 'Fake' })
      await polite.exited
      expect(polite.signalCode).toBe('SIGTERM')

      const widgets = await startFakeApp(root, false, join(root, 'macos/build/debug/Fake.app/Contents/PlugIns/NitroUIWidgets.appex/Contents/MacOS/NitroUIWidgets'))
      apps.push(widgets)
      await stopRunningApp(root, { name: 'Fake', product: 'Fake' })
      await widgets.exited
      expect(widgets.signalCode).toBe('SIGTERM')

      const stubborn = await startFakeApp(root, true)
      apps.push(stubborn)
      const started = Date.now()
      await stopRunningApp(root, { name: 'Fake', product: 'Fake' })
      await stubborn.exited
      expect(stubborn.signalCode).toBe('SIGKILL')
      expect(Date.now() - started).toBeGreaterThanOrEqual(4500)
    } finally {
      for (const app of apps) if (app.exitCode === null && app.signalCode === null) app.kill('SIGKILL')
      await rm(root, { recursive: true, force: true })
    }
  }, 20_000)

  test('skips a process that already exited or belongs to another user', async () => {
    const exited = Bun.spawn(['true'])
    await exited.exited
    expect(sendSignal(exited.pid, 0)).toBe(false)
    // launchd runs as root, so signalling it fails with EPERM.
    expect(sendSignal(1, 0)).toBe(false)
    expect(sendSignal(process.pid, 0)).toBe(true)
  })

  test('does nothing when no instance runs', async () => {
    await stopRunningApp(tmpdir(), { name: 'Missing', product: 'Missing' })
  })
})
