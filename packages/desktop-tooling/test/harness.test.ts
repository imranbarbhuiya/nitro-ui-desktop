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

async function waitUntilClosed(port: number): Promise<boolean> {
  for (let attempt = 0; attempt < 100 && (await isListening(port)); attempt += 1) await Bun.sleep(20)
  return (await isListening(port)) === false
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

describe('startHarnessServers', () => {
  test('starts each server, waits for its port, and stops them', async () => {
    const cwd = await temporaryDirectory()
    const ports = [freePort(), freePort()]
    const stop = await startHarnessServers(ports.map((port) => ({ command: serverCommand(port), port: port })), { cwd: cwd, reuse: false })
    try {
      expect(await Promise.all(ports.map(isListening))).toEqual([true, true])
    } finally {
      stop()
    }
    expect(await Promise.all(ports.map(waitUntilClosed))).toEqual([true, true])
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
      const stop = await startHarnessServers([{ command: ['/usr/bin/false'], port: taken.port }], { cwd: cwd, reuse: true })
      expect(log.mock.calls).toEqual([[`Using the server already listening on port ${taken.port}.`]])
      stop()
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
    expect(await waitUntilClosed(first)).toBe(true)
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
  test('parseMilliseconds takes positive whole numbers and falls back when unset', () => {
    expect(parseMilliseconds(undefined, '--test-timeout', 5000)).toBe(5000)
    expect(parseMilliseconds('250', '--test-timeout', 5000)).toBe(250)
    for (const value of ['0', '-1', '1.5', 'soon', '']) {
      expect(() => parseMilliseconds(value, '--test-timeout', 5000)).toThrow(
        `Invalid --test-timeout value "${value}". Expected a positive number of milliseconds.`,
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

function runOptions(root: string, overrides: Partial<HarnessRunOptions> = {}): HarnessRunOptions {
  return {
    root: root,
    entry: join(root, 'src/index.tsx'),
    platform: 'ios',
    reactCompiler: true,
    plugins: [],
    patterns: ['^tests/'],
    ignored: [join(root, 'macos')],
    testNamePattern: 'adds',
    testTimeout: 5000,
    launchTimeout: 120_000,
    servers: [],
    reuseServers: false,
    launch: async () => {},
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

  test('passes the run to the installed harness, launches through the caller, and stops the servers and the app', async () => {
    const root = await appWithHarness(`
      export async function runHarness(options) {
        const { launch, ...rest } = options
        globalThis.harnessRunOptions = rest
        await launch('http://localhost:5000', 5000)
        return ${JSON.stringify(summary)}
      }
    `)
    const port = freePort()
    const events: string[] = []
    const result = await runHarnessTests(runOptions(root, {
      servers: [{ command: serverCommand(port), port: port }],
      // The servers are up before the app launches.
      launch: async (serverURL) => void events.push(`launch ${serverURL}, server listening: ${await isListening(port)}`),
      stopApp: () => void events.push('stop'),
    }))

    expect(result).toEqual(summary)
    expect(events).toEqual(['launch http://localhost:5000, server listening: true', 'stop'])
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
    expect(await waitUntilClosed(port)).toBe(true)
  })

  test('stops the servers and the app when the harness throws', async () => {
    const root = await appWithHarness(`export async function runHarness() { throw new Error('No *.harness.ts or *.harness.tsx files found for ios.') }\n`)
    const port = freePort()
    let stopped = 0
    await expect(
      runHarnessTests(runOptions(root, { servers: [{ command: serverCommand(port), port: port }], stopApp: () => void (stopped += 1) })),
    ).rejects.toThrow('No *.harness.ts or *.harness.tsx files found for ios.')
    expect(stopped).toBe(1)
    expect(await waitUntilClosed(port)).toBe(true)
  })

  test('rejects a harness whose result is not a run summary', async () => {
    const root = await appWithHarness('export async function runHarness() { return { passed: true } }\n')
    await expect(runHarnessTests(runOptions(root))).rejects.toThrow()
  })
})
