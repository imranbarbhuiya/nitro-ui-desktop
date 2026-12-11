import { afterEach, describe, expect, test } from 'bun:test'
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { isListening } from '#tooling/harness'
import { runCapture } from '#tooling/run'
import { REQUIRED_NITRO_UI_PACKAGES, SUPPORTED_NITRO_CORE_VERSION, SUPPORTED_NITRO_UI_VERSION } from '#tooling/versions'
import { readMacOSConfig, readOptionalAppConfig } from '../src/config'
import { lastBuild, sendSignal } from '../src/runApp'
import { testOutputPath, testWorkerCommand } from '../src/test'
import { testLaunchArgs, type TestWorkerOptions } from '../src/testWorker'
import { verifyInstalledVersions } from '../src/versions'
import { notMacOS } from './macosOnly'

const binPath = resolve(import.meta.dir, '../src/bin.js')
const directories: string[] = []

/** An app directory with a `macos/config.json`. */
async function createApp(appConfig?: unknown): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'nitro-macos-test-command-')))
  directories.push(root)
  await mkdir(join(root, 'macos'), { recursive: true })
  // As in any installed app. Without a node_modules folder, Bun downloads a missing package instead of failing to resolve it.
  await mkdir(join(root, 'node_modules'))
  await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'harness-app', type: 'module' }))
  await writeFile(join(root, 'macos/config.json'), JSON.stringify({ name: 'Harness', product: 'Harness', bundleId: 'com.example.harness' }))
  if (appConfig !== undefined) await writeFile(join(root, 'app.json'), JSON.stringify(appConfig))
  return root
}

async function writeModule(root: string, name: string, version: string, files: Record<string, string> = {}, manifest: object = {}): Promise<void> {
  const directory = join(root, 'node_modules', name)
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, 'package.json'), JSON.stringify({ name: name, version: version, ...manifest }))
  for (const [file, contents] of Object.entries(files)) {
    await mkdir(resolve(directory, file, '..'), { recursive: true })
    await writeFile(join(directory, file), contents)
  }
}

/** The NitroUI packages the version check needs, at the supported versions. */
async function installNitroUI(root: string): Promise<void> {
  for (const name of [...REQUIRED_NITRO_UI_PACKAGES, 'nitro-ui-layout-starlight']) await writeModule(root, name, SUPPORTED_NITRO_UI_VERSION)
  await writeModule(root, 'nitro-core', SUPPORTED_NITRO_CORE_VERSION)
}

/** A stand-in `nitro-ui-harness` whose host launches the app once, records what it was given, and reports `failed` files. */
async function installHarness(root: string, version = SUPPORTED_NITRO_UI_VERSION): Promise<void> {
  await writeModule(
    root,
    'nitro-ui-harness',
    version,
    {
      'src/host/index.ts': `
        import { join } from 'node:path'
        export async function runHarness(options) {
          const { launch, ...rest } = options
          await launch('http://localhost:4321', 4321)
          // Long enough for the stand-in app to record its arguments.
          await Bun.sleep(400)
          await Bun.write(join(options.root, 'harness-options.json'), JSON.stringify(rest))
          const failed = process.env.FAKE_HARNESS_FAILED_FILES === undefined ? 0 : Number(process.env.FAKE_HARNESS_FAILED_FILES)
          return { files: { passed: 1, failed: failed }, tests: { passed: 2, failed: failed, skipped: 0, todo: 0 } }
        }
      `,
    },
    { type: 'module', exports: { './host': './src/host/index.ts', './package.json': './package.json' } },
  )
}

/** A stand-in for the built app: a script that records its arguments and PID, prints a line, and runs until killed. */
async function installBuiltApp(root: string): Promise<string> {
  const directory = join(root, 'macos/build/debug/Harness.app/Contents/MacOS')
  await mkdir(directory, { recursive: true })
  const executable = join(directory, 'Harness')
  await writeFile(executable, '#!/bin/sh\nprintf \'%s\\n\' "$@" > "$0.args"\necho $$ > "$0.pid"\necho app output\nwhile :; do sleep 0.1; done\n')
  await chmod(executable, 0o755)
  return executable
}

function freePort(): number {
  const listener = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
  const port = listener.port
  listener.stop(true)
  return port
}

const cli = (args: string[], env?: Record<string, string | undefined>) =>
  runCapture([process.execPath, binPath, ...args], { cwd: tmpdir(), env: env })

afterEach(async () => {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true })
})

describe('harness servers in app.json', () => {
  test('are read as upstream declares them, and default to none', async () => {
    const servers = [
      { command: ['bun', 'test-server/server.ts'], port: 9876 },
      { command: ['bun', 'test-server/rawHeaders.ts'], port: 9877 },
    ]
    const root = await createApp({ harness: { servers: servers } })
    expect((await readOptionalAppConfig(root)).harness.servers).toEqual(servers)
    expect((await readMacOSConfig(root)).harnessServers).toEqual(servers)

    const plain = await createApp()
    expect((await readMacOSConfig(plain)).harnessServers).toEqual([])
    const empty = await createApp({ harness: {} })
    expect((await readMacOSConfig(empty)).harnessServers).toEqual([])
  })

  test('name the problem when a server is malformed', async () => {
    const root = await createApp({ harness: { servers: [{ command: 'bun server.ts', port: 99999 }] } })
    const error = await readMacOSConfig(root).catch((thrown: unknown) => thrown)
    expect(error).toBeInstanceOf(Error)
    expect(String(error)).toContain(`Invalid ${join(root, 'app.json')}`)
    expect(String(error)).toContain('harness.servers.0.command')
    expect(String(error)).toContain('harness.servers.0.port')
  })
})

describe('test command arguments', () => {
  const workerOptions: TestWorkerOptions = {
    root: '/app',
    entry: '/app/src/index.tsx',
    app: { name: 'My App', product: 'MyApp' },
    executablePath: '/app/macos/build/debug/My App.app/Contents/MacOS/MyApp',
    outputPath: '/app/.nitro/macos/logs/test.log',
    reactCompiler: true,
    plugins: [],
    patterns: ['^tests/'],
    ignored: ['/app/macos'],
    testNamePattern: undefined,
    testTimeout: 5000,
    launchTimeout: 120_000,
    servers: [],
    reuseServers: false,
  }

  test('the worker runs under the bundler preload with its options as one argument', () => {
    const command = testWorkerCommand({ bun: '/bin/bun', preload: '/pkg/src/preload.ts', worker: '/pkg/src/testWorker.ts', workerOptions: workerOptions })
    expect(command.slice(0, 4)).toEqual(['/bin/bun', '--preload', '/pkg/src/preload.ts', '/pkg/src/testWorker.ts'])
    expect(command).toHaveLength(5)
    expect(JSON.parse(command[4] ?? '')).toEqual(JSON.parse(JSON.stringify(workerOptions)))
  })

  test('the app launches against the harness server as a test run', () => {
    expect(testLaunchArgs('/app/macos/build/debug/My App.app/Contents/MacOS/MyApp', 'http://localhost:53122')).toEqual([
      '/app/macos/build/debug/My App.app/Contents/MacOS/MyApp',
      '-NitroUIDevServerURL',
      'http://localhost:53122',
      '-NitroUITestRun',
      'YES',
    ])
  })

  test("the app's output goes to its own log", () => {
    expect(testOutputPath('/app')).toBe(join('/app', '.nitro/macos/logs/test.log'))
  })
})

describe('lastBuild', () => {
  test('finds the built executable, and says how to build when there is none', async () => {
    const root = await createApp()
    const expected = join(root, 'macos/build/debug/Harness.app/Contents/MacOS/Harness')
    await expect(lastBuild(root, false)).rejects.toThrow(`No build at ${expected}. Build the app first with \`nitro-ui-macos build\`.`)
    await installBuiltApp(root)
    expect((await lastBuild(root, false)).executablePath).toBe(expected)
    await expect(lastBuild(root, true)).rejects.toThrow('Build the app first with `nitro-ui-macos build --release`.')
  })
})

describe('nitro-ui-harness version', () => {
  test('is checked against the pinned NitroUI version when the app has it', async () => {
    const check = async (harnessVersion: string | undefined) => {
      const root = await createApp()
      await installNitroUI(root)
      if (harnessVersion !== undefined) await installHarness(root, harnessVersion)
      return verifyInstalledVersions({ root: root, searchRoots: [root], layoutEngine: 'nitro-ui-layout-starlight' })
    }
    expect((await check(undefined)).has('nitro-ui-harness')).toBe(false)
    expect((await check(SUPPORTED_NITRO_UI_VERSION)).get('nitro-ui-harness')?.version).toBe(SUPPORTED_NITRO_UI_VERSION)
    await expect(check('0.4.0')).rejects.toThrow(`Unsupported nitro-ui-harness version 0.4.0 (expected ${SUPPORTED_NITRO_UI_VERSION})`)
  })
})

describe('nitro-ui-macos test', () => {
  test('rejects options it does not take and values that are not valid, before building', async () => {
    const root = await createApp()
    const cases: [string[], string][] = [
      [['test', '--attach'], "test doesn't take --attach."],
      [['test', '--release'], "test doesn't take --release."],
      [['test', '--root', root, '--test-timeout', 'soon'], 'Invalid --test-timeout value "soon". Expected a positive number of milliseconds.'],
      [['test', '--root', root, '--launch-timeout', '0'], 'Invalid --launch-timeout value "0". Expected a positive number of milliseconds.'],
      [['test', '--root', root, '('], 'The file pattern "(" is not a regular expression:'],
      [['test', '--root', root, '-t', '['], '--test-name-pattern "[" is not a regular expression:'],
    ]
    for (const [args, message] of cases) {
      const result = await cli(args)
      expect(result.exitCode).toBe(1)
      expect(result.stderr).toStartWith(message)
    }
  })

  test('takes file patterns, and says how to install the harness when the app does not have it', async () => {
    const root = await createApp()
    const result = await cli(['test', '--root', root, 'fetch', 'websocket\\.harness'])
    expect(result.exitCode).toBe(1)
    expect(result.stderr.trim()).toBe(
      `nitro-ui-harness is not installed in ${root}. Add it with \`bun add -d nitro-ui-harness@${SUPPORTED_NITRO_UI_VERSION}\`.`,
    )
  })

  test('--skip-build needs a build', async () => {
    const root = await createApp()
    await installHarness(root)
    const result = await cli(['test', '--root', root, '--skip-build'])
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toStartWith(`No build at ${join(root, 'macos/build/debug/Harness.app/Contents/MacOS/Harness')}.`)
  })

  test.skipIf(notMacOS)('runs the harness against the last build with the test servers, then stops the app and the servers', async () => {
    const port = freePort()
    const serverCommand = [process.execPath, '-e', `Bun.listen({ hostname: '127.0.0.1', port: ${port}, socket: { data() {} } }); setInterval(() => {}, 1000)`]
    const root = await createApp({ reactCompiler: false, harness: { servers: [{ command: serverCommand, port: port }] } })
    await installNitroUI(root)
    await installHarness(root)
    const executable = await installBuiltApp(root)

    const result = await cli(['test', '--root', root, '--skip-build', '--test-timeout', '1500', '-t', 'adds', '^tests/'])
    expect(result.stderr).toBe('')
    expect(result.exitCode).toBe(0)

    expect((await readFile(`${executable}.args`, 'utf8')).trim().split('\n')).toEqual(['-NitroUIDevServerURL', 'http://localhost:4321', '-NitroUITestRun', 'YES'])
    expect(JSON.parse(await readFile(join(root, 'harness-options.json'), 'utf8'))).toEqual({
      root: root,
      entry: join(root, 'src/index.tsx'),
      platform: 'ios',
      patterns: ['^tests/'],
      ignored: [join(root, 'ios/NitroUI.xcodeproj'), join(root, 'macos'), join(root, '.nitro')],
      testNamePattern: 'adds',
      testTimeout: 1500,
      launchTimeout: 120_000,
      reactCompiler: false,
      plugins: [],
    })
    expect(await readFile(testOutputPath(root), 'utf8')).toBe('app output\n')
    const pid = Number(await readFile(`${executable}.pid`, 'utf8'))
    for (let attempt = 0; attempt < 50 && sendSignal(pid, 0); attempt += 1) await Bun.sleep(20)
    expect(sendSignal(pid, 0)).toBe(false)
    for (let attempt = 0; attempt < 50 && (await isListening(port)); attempt += 1) await Bun.sleep(20)
    expect(await isListening(port)).toBe(false)
  }, 30_000)

  test.skipIf(notMacOS)('exits with status 1 when a test file failed', async () => {
    const root = await createApp()
    await installNitroUI(root)
    await installHarness(root)
    await installBuiltApp(root)
    const result = await cli(['test', '--root', root, '--skip-build'], { ...process.env, FAKE_HARNESS_FAILED_FILES: '2' })
    expect(result.exitCode).toBe(1)
  }, 30_000)

  test.skipIf(notMacOS)('refuses a test server port that is already in use unless told to reuse it', async () => {
    const taken = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
    try {
      const root = await createApp({ harness: { servers: [{ command: ['bun', 'server.ts'], port: taken.port }] } })
      await installNitroUI(root)
      await installHarness(root)
      await installBuiltApp(root)

      const refused = await cli(['test', '--root', root, '--skip-build'])
      expect(refused.exitCode).toBe(1)
      expect(refused.stderr.trim()).toBe(
        `Port ${taken.port} is already in use, so \`bun server.ts\` can't start. Stop the process using it, or pass --reuse-servers to run the tests against it.`,
      )

      const reused = await cli(['test', '--root', root, '--skip-build', '--reuse-servers'])
      expect(reused.exitCode).toBe(0)
      expect(reused.stdout).toContain(`Using the server already listening on port ${taken.port}.`)
      expect(await isListening(taken.port)).toBe(true)
    } finally {
      taken.stop(true)
    }
  }, 30_000)
})
