import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  assertRegularExpression,
  harnessConfigSchema,
  harnessHostPath,
  isListening,
  parseMilliseconds,
  runHarnessTests,
  startHarnessServers,
  type HarnessRunOptions,
} from '../src/harness'
import { SUPPORTED_NITRO_UI_VERSION } from '../src/versions'

const directories: string[] = []
async function temporaryDirectory(): Promise<string> {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'nitro-harness-')))
  directories.push(directory)
  return directory
}
afterEach(async () => {
  // A server stopped a moment ago can still hold its working directory on Windows.
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
})

/** A port nothing listens on. */
function freePort(): number {
  const listener = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
  const port = listener.port
  listener.stop(true)
  return port
}

/** A command that listens on `port` until it is killed. */
function serverCommand(port: number): string[] {
  return [process.execPath, '-e', `Bun.listen({ hostname: '127.0.0.1', port: ${port}, socket: { data() {} } }); setInterval(() => {}, 1000)`]
}

describe('harnessConfigSchema', () => {
  test('defaults to no servers', () => {
    expect(harnessConfigSchema.parse(undefined)).toEqual({ servers: [] })
    expect(harnessConfigSchema.parse({})).toEqual({ servers: [] })
  })

  test('reads servers as upstream app.json declares them', () => {
    const servers = [
      { command: ['bun', 'test-server/server.ts'], port: 9876 },
      { command: ['bun', 'test-server/rawHeaders.ts'], port: 9877 },
    ]
    expect(harnessConfigSchema.parse({ servers: servers })).toEqual({ servers: servers })
  })

  test('rejects a server without a command or with a port out of range', () => {
    expect(harnessConfigSchema.safeParse({ servers: [{ command: [], port: 9876 }] }).success).toBe(false)
    expect(harnessConfigSchema.safeParse({ servers: [{ command: ['bun'], port: 0 }] }).success).toBe(false)
    expect(harnessConfigSchema.safeParse({ servers: [{ command: ['bun'], port: 70000 }] }).success).toBe(false)
    expect(harnessConfigSchema.safeParse({ servers: [{ command: 'bun server.ts', port: 9876 }] }).success).toBe(false)
  })
})

/** A command that writes its PID to `pidFile`, then does what `script` says. */
function recordingCommand(pidFile: string, script: string): string[] {
  return [process.execPath, '-e', `await Bun.write(${JSON.stringify(pidFile)}, String(process.pid)); ${script}`]
}

const listenScript = (port: number): string => `Bun.listen({ hostname: '127.0.0.1', port: ${port}, socket: { data() {} } }); setInterval(() => {}, 1000)`

async function readPid(path: string): Promise<number> {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const pid = Number(await Bun.file(path).text().catch(() => ''))
    if (pid > 0) return pid
    await Bun.sleep(25)
  }
  throw new Error(`No PID in ${path}.`)
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function waitUntilExited(pid: number): Promise<boolean> {
  for (let attempt = 0; attempt < 200 && isRunning(pid); attempt += 1) await Bun.sleep(25)
  return isRunning(pid) === false
}

const notPosix = process.platform === 'win32'

describe('startHarnessServers', () => {
  test('starts each server, waits for its port, and stops them', async () => {
    const cwd = await temporaryDirectory()
    const ports = [freePort(), freePort()]
    const servers = await startHarnessServers(ports.map((port) => ({ command: serverCommand(port), port: port })), { cwd: cwd, reuse: false })
    try {
      expect(await Promise.all(ports.map(isListening))).toEqual([true, true])
      expect(servers.failure()).toBeUndefined()
    } finally {
      await servers.stop()
    }
    // No waiting: `stop` returns once the servers are gone.
    expect(await Promise.all(ports.map(isListening))).toEqual([false, false])
  })

  test('refuses a port that already has a listener, and starts nothing', async () => {
    const cwd = await temporaryDirectory()
    const free = freePort()
    const taken = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
    try {
      const servers = [
        { command: serverCommand(free), port: free },
        { command: ['bun', 'server.ts'], port: taken.port },
      ]
      await expect(startHarnessServers(servers, { cwd: cwd, reuse: false })).rejects.toThrow(
        `Port ${taken.port} is already in use, so \`bun server.ts\` can't start. Stop the process using it, or pass --reuse-servers to run the tests against it.`,
      )
      expect(await isListening(free)).toBe(false)
    } finally {
      taken.stop(true)
    }
  })

  test('with reuse, uses the listener that is there and leaves it running', async () => {
    const cwd = await temporaryDirectory()
    const taken = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      const servers = await startHarnessServers([{ command: ['/usr/bin/false'], port: taken.port }], { cwd: cwd, reuse: true })
      expect(log.mock.calls).toEqual([[`Using the server already listening on port ${taken.port}.`]])
      expect(servers.groups()).toEqual([])
      await servers.stop()
      expect(await isListening(taken.port)).toBe(true)
    } finally {
      log.mockRestore()
      taken.stop(true)
    }
  })

  test('reports a server that exits before listening, and stops the ones already started', async () => {
    const cwd = await temporaryDirectory()
    const first = freePort()
    const second = freePort()
    const servers = [
      { command: serverCommand(first), port: first },
      { command: [process.execPath, '-e', 'process.exit(3)'], port: second },
    ]
    await expect(startHarnessServers(servers, { cwd: cwd, reuse: false })).rejects.toThrow(`exited with status 3 before listening on port ${second}.`)
    expect(await isListening(first)).toBe(false)
  })

  test('reports a server command that does not exist', async () => {
    const cwd = await temporaryDirectory()
    const port = freePort()
    await expect(startHarnessServers([{ command: ['/nonexistent/server'], port: port }], { cwd: cwd, reuse: false })).rejects.toThrow(
      /^`\/nonexistent\/server` could not be started \(.*\) before listening on port \d+\.$/,
    )
  })

  test('fails when the server exits and something else answers on its port', async () => {
    const cwd = await temporaryDirectory()
    const port = freePort()
    const marker = join(cwd, 'started')
    // The server never listens (as when it can't bind) and exits once another process has taken the port.
    const command = [
      process.execPath,
      '-e',
      `await Bun.write(${JSON.stringify(marker)}, 'x'); for (;;) { try { (await Bun.connect({ hostname: '127.0.0.1', port: ${port}, socket: { data() {} } })).end(); break } catch { await Bun.sleep(20) } }`,
    ]
    const starting = startHarnessServers([{ command: command, port: port }], { cwd: cwd, reuse: false })
    const outcome = starting.then(() => 'started', (error: unknown) => (error instanceof Error ? error.message : String(error)))
    // The server is started after the port was found free, so the other process takes the port only now.
    for (let attempt = 0; attempt < 400 && (await Bun.file(marker).exists()) === false; attempt += 1) await Bun.sleep(25)
    const foreign = Bun.listen({ hostname: '127.0.0.1', port: port, socket: { data() {} } })
    try {
      expect(await outcome).toBe(
        `\`${command.join(' ')}\` exited with status 0 (or went to the background), and something else answers on port ${port}. ` +
        `Stop that process, or pass --reuse-servers to run the tests against it.`,
      )
      expect(await isListening(port)).toBe(true)
    } finally {
      foreign.stop(true)
    }
  }, 20_000)

  test('records a server that exits while the tests run', async () => {
    const cwd = await temporaryDirectory()
    const port = freePort()
    const command = [process.execPath, '-e', `Bun.listen({ hostname: '127.0.0.1', port: ${port}, socket: { data() {} } }); await Bun.sleep(600); process.exit(4)`]
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const servers = await startHarnessServers([{ command: command, port: port }], { cwd: cwd, reuse: false })
      expect(servers.failure()).toBeUndefined()
      const expected = `\`${command.join(' ')}\` exited with status 4 while the tests were running, so they ran without the server on port ${port}.`
      for (let attempt = 0; attempt < 200 && servers.failure() === undefined; attempt += 1) await Bun.sleep(25)
      expect(servers.failure()).toBe(expected)
      expect(error.mock.calls).toEqual([[expected]])
      // Its process group is over, so nothing may signal that id again.
      expect(servers.groups()).toEqual([])
      await servers.stop()
    } finally {
      error.mockRestore()
    }
  })

  test('a server stopped by stop is not a failure', async () => {
    const cwd = await temporaryDirectory()
    const port = freePort()
    const servers = await startHarnessServers([{ command: serverCommand(port), port: port }], { cwd: cwd, reuse: false })
    await servers.stop()
    await Bun.sleep(50)
    expect(servers.failure()).toBeUndefined()
  })

  test.skipIf(notPosix)('kills a server that ignores SIGTERM, about two seconds after asking', async () => {
    const cwd = await temporaryDirectory()
    const port = freePort()
    const pidFile = join(cwd, 'server.pid')
    const command = recordingCommand(pidFile, `process.on('SIGTERM', () => {}); ${listenScript(port)}`)
    const servers = await startHarnessServers([{ command: command, port: port }], { cwd: cwd, reuse: false })
    const pid = await readPid(pidFile)
    const started = performance.now()
    await servers.stop()
    const took = performance.now() - started
    expect(await isListening(port)).toBe(false)
    expect(await waitUntilExited(pid)).toBe(true)
    expect(took).toBeGreaterThan(1500)
    expect(took).toBeLessThan(6000)
  }, 15_000)

  test.skipIf(notPosix)('stops the processes a server started, and reports its process group', async () => {
    const cwd = await temporaryDirectory()
    const port = freePort()
    const pidFile = join(cwd, 'listener.pid')
    const listener = recordingCommand(pidFile, listenScript(port)).map((part) => `'${part.replaceAll("'", `'\\''`)}'`).join(' ')
    // Like `npm run server`: the command that is started is not the process that listens.
    const servers = await startHarnessServers([{ command: ['/bin/sh', '-c', `${listener} & wait`], port: port }], { cwd: cwd, reuse: false })
    const pid = await readPid(pidFile)
    const groups = servers.groups()
    expect(groups).toHaveLength(1)
    expect(groups[0]).not.toBe(pid)
    const ps = Bun.spawnSync(['ps', '-o', 'pgid=', '-p', String(pid)])
    expect(Number(ps.stdout.toString().trim())).toBe(groups[0] ?? 0)

    await servers.stop()
    expect(await isListening(port)).toBe(false)
    // It is not this process's child, so only the process table says when it is gone.
    expect(await waitUntilExited(pid)).toBe(true)
  })

  test.skipIf(notPosix)('kills the servers when the process exits without stopping them, even while one is still starting', async () => {
    const cwd = await temporaryDirectory()
    const port = freePort()
    const neverListens = freePort()
    const first = join(cwd, 'first.pid')
    const second = join(cwd, 'second.pid')
    const servers = [
      { command: recordingCommand(first, `process.on('SIGTERM', () => {}); ${listenScript(port)}`), port: port },
      { command: recordingCommand(second, `process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)`), port: neverListens },
    ]
    // A process that starts the servers and exits, as the CLI does on a signal, while the second server is starting.
    const script = `
      import { startHarnessServers } from ${JSON.stringify(join(import.meta.dir, '../src/harness.ts'))}
      startHarnessServers(${JSON.stringify(servers)}, { cwd: ${JSON.stringify(cwd)}, reuse: false })
      for (;;) {
        if ((await Bun.file(${JSON.stringify(second)}).exists())) process.exit(0)
        await Bun.sleep(25)
      }
    `
    await writeFile(join(cwd, 'starter.ts'), script)
    const starter = Bun.spawn([process.execPath, join(cwd, 'starter.ts')], { cwd: cwd, stdin: 'ignore', stdout: 'inherit', stderr: 'inherit' })
    expect(await starter.exited).toBe(0)
    const pids = [await readPid(first), await readPid(second)]
    try {
      expect(await Promise.all(pids.map(waitUntilExited))).toEqual([true, true])
      expect(await isListening(port)).toBe(false)
    } finally {
      for (const pid of pids) if (isRunning(pid)) process.kill(pid, 'SIGKILL')
    }
  }, 20_000)

  test('refuses two servers on one port', () => {
    const servers = [
      { command: ['bun', 'a.ts'], port: 9876 },
      { command: ['bun', 'b.ts'], port: 9876 },
    ]
    const result = harnessConfigSchema.safeParse({ servers: servers })
    expect(result.success).toBe(false)
    expect(result.error?.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`)).toEqual(['servers.1.port: port 9876 is already used by servers.0'])
  })

  test('gives up on a server that never listens', async () => {
    const cwd = await temporaryDirectory()
    const port = freePort()
    const servers = [{ command: [process.execPath, '-e', 'setInterval(() => {}, 1000)'], port: port }]
    await expect(startHarnessServers(servers, { cwd: cwd, reuse: false, startTimeout: 300 })).rejects.toThrow(
      `did not listen on port ${port} within 0.3 s.`,
    )
  })
})

describe('option parsing', () => {
  test('parseMilliseconds takes whole numbers a timer can wait for, and falls back when unset', () => {
    expect(parseMilliseconds(undefined, '--test-timeout', 5000)).toBe(5000)
    expect(parseMilliseconds('250', '--test-timeout', 5000)).toBe(250)
    expect(parseMilliseconds('2147483647', '--test-timeout', 5000)).toBe(2_147_483_647)
    for (const value of ['0', '-1', '1.5', 'soon', '', '1e3', '0x10', ' 5 ', '+5', '2147483648', '99999999999999999999']) {
      expect(() => parseMilliseconds(value, '--test-timeout', 5000)).toThrow(
        `Invalid --test-timeout value "${value}". Expected a whole number of milliseconds from 1 to 2147483647.`,
      )
    }
  })

  test('assertRegularExpression names the option and the pattern', () => {
    expect(() => assertRegularExpression('fetch\\.harness', 'The file pattern')).not.toThrow()
    expect(() => assertRegularExpression('(', '--test-name-pattern')).toThrow(/^--test-name-pattern "\(" is not a regular expression: /)
  })
})

/** An app directory with a stand-in `nitro-ui-harness` whose host module is `hostSource`. */
async function appWithHarness(hostSource: string): Promise<string> {
  const root = await temporaryDirectory()
  const harness = join(root, 'node_modules/nitro-ui-harness')
  await mkdir(join(harness, 'src/host'), { recursive: true })
  await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'app', type: 'module' }))
  await writeFile(
    join(harness, 'package.json'),
    JSON.stringify({ name: 'nitro-ui-harness', version: SUPPORTED_NITRO_UI_VERSION, type: 'module', exports: { './host': './src/host/index.ts', './package.json': './package.json' } }),
  )
  await writeFile(join(harness, 'src/host/index.ts'), hostSource)
  return root
}

/** An app that keeps running. */
const runningApp = { exited: new Promise<void>(() => {}) }

function runOptions(root: string, overrides: Partial<HarnessRunOptions> = {}): HarnessRunOptions {
  return {
    root: root,
    entry: join(root, 'src/index.tsx'),
    platform: 'ios',
    reactCompiler: true,
    envFile: undefined,
    plugins: [],
    patterns: ['^tests/'],
    ignored: [join(root, 'macos')],
    testNamePattern: 'adds',
    testTimeout: 5000,
    launchTimeout: 120_000,
    launch: async () => runningApp,
    stopApp: () => {},
    ...overrides,
  }
}

describe('harnessHostPath', () => {
  test('says how to install the harness when the app does not have it', async () => {
    const root = await temporaryDirectory()
    await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'app' }))
    // As in any installed app. Without a node_modules folder, Bun downloads a missing package instead of failing to resolve it.
    await mkdir(join(root, 'node_modules'))
    expect(() => harnessHostPath(root)).toThrow(
      `nitro-ui-harness is not installed in ${root}. Add it with \`bun add -d nitro-ui-harness@${SUPPORTED_NITRO_UI_VERSION}\`.`,
    )
  })

  test("resolves the app's own copy", async () => {
    const root = await appWithHarness('export async function runHarness() {}\n')
    expect(harnessHostPath(root)).toBe(join(root, 'node_modules/nitro-ui-harness/src/host/index.ts'))
  })
})

describe('runHarnessTests', () => {
  const summary = { files: { passed: 1, failed: 1 }, tests: { passed: 3, failed: 1, skipped: 2, todo: 0 } }

  test('passes the run to the installed harness, launches through the caller, and stops the app', async () => {
    const root = await appWithHarness(`
      export async function runHarness(options) {
        const { launch, ...rest } = options
        globalThis.harnessRunOptions = rest
        await launch('http://localhost:5000', 5000)
        return ${JSON.stringify(summary)}
      }
    `)
    const events: string[] = []
    const result = await runHarnessTests(runOptions(root, {
      launch: async (serverURL) => {
        events.push(`launch ${serverURL}`)
        return runningApp
      },
      stopApp: () => void events.push('stop'),
    }))

    expect(result).toEqual(summary)
    expect(events).toEqual(['launch http://localhost:5000', 'stop'])
    expect((globalThis as { harnessRunOptions?: unknown }).harnessRunOptions).toEqual({
      root: root,
      entry: join(root, 'src/index.tsx'),
      platform: 'ios',
      patterns: ['^tests/'],
      ignored: [join(root, 'macos')],
      testNamePattern: 'adds',
      testTimeout: 5000,
      launchTimeout: 120_000,
      reactCompiler: true,
      plugins: [],
    })
  })

  test('stops the app when the harness throws', async () => {
    const root = await appWithHarness(`export async function runHarness() { throw new Error('No *.harness.ts or *.harness.tsx files found for ios.') }\n`)
    let stopped = 0
    await expect(runHarnessTests(runOptions(root, { stopApp: () => void (stopped += 1) }))).rejects.toThrow(
      'No *.harness.ts or *.harness.tsx files found for ios.',
    )
    expect(stopped).toBe(1)
  })

  test('rejects a harness whose result is not a run summary', async () => {
    const root = await appWithHarness('export async function runHarness() { return { passed: true } }\n')
    await expect(runHarnessTests(runOptions(root))).rejects.toThrow()
  })

  test('gives up when the app exits and the harness keeps waiting for it to connect', async () => {
    // The harness waits for a connection for the whole launch timeout, which is two minutes by default.
    const root = await appWithHarness(`
      export async function runHarness(options) {
        await options.launch('http://localhost:5000', 5000)
        await new Promise(() => {})
      }
    `)
    let stopped = 0
    const started = performance.now()
    await expect(
      runHarnessTests(runOptions(root, { exitGrace: 100, launch: async () => ({ exited: Promise.resolve() }), stopApp: () => void (stopped += 1) })),
    ).rejects.toThrow('The app exited before it connected to the harness.')
    expect(performance.now() - started).toBeLessThan(3000)
    expect(stopped).toBe(1)
  })

  test('keeps going when the harness relaunches the app after it exits', async () => {
    // A connected app that crashes: the harness reports the test, launches the app again and runs the next file.
    const root = await appWithHarness(`
      export async function runHarness(options) {
        await options.launch('http://localhost:5000', 5000)
        await Bun.sleep(50)
        await options.launch('http://localhost:5000', 5000)
        await Bun.sleep(400)
        return ${JSON.stringify(summary)}
      }
    `)
    let launches = 0
    const result = await runHarnessTests(runOptions(root, {
      exitGrace: 100,
      launch: async () => {
        launches += 1
        return launches === 1 ? { exited: Promise.resolve() } : runningApp
      },
    }))
    expect(result).toEqual(summary)
    expect(launches).toBe(2)
  })

  test('keeps the result when the app exits as the last file ends', async () => {
    const root = await appWithHarness(`
      export async function runHarness(options) {
        await options.launch('http://localhost:5000', 5000)
        await Bun.sleep(30)
        return ${JSON.stringify(summary)}
      }
    `)
    const result = await runHarnessTests(runOptions(root, { exitGrace: 100, launch: async () => ({ exited: Promise.resolve() }) }))
    await Bun.sleep(200)
    expect(result).toEqual(summary)
  })
})
