// The dev loop test: runs `nitro-ui-windows start` on a free loopback port and the Debug build against it (see
// windows/native/DevLoopTest.cpp for the checks the app makes).
//
//   bun scripts/devLoopTest.ts [--out <directory>] [--only app|cli|launcher|exit]
//
// Needs a Debug build (`bun run build`). It checks that the dev server listens on 127.0.0.1 only, answers the app's
// requests (edit src/DevLoopProbe.tsx, break and fix it, stop and restart the dev server), launches the app once more
// through `nitro-ui-windows run --attach --server` as a developer would, then launches it against a port nothing
// listens on to check the launcher. Last, it has the app call AppHost::exit (src/exitProbe.ts): from its bundle's top
// level before the root window exists, again with code after the call that throws, and from the root callback, once with
// the bundled JS and once from the dev server; from an onStarted hook; and between a reload and the launch it queued.
// src/DevLoopProbe.tsx is put back and every process it started is stopped on every exit path. Exits 0 when every check
// passed.
import { spawn, spawnSync, type Subprocess } from 'bun'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

const app = join(import.meta.dir, '..')
// The PC's own architecture (an x64 Bun under emulation on ARM64 still reports ARM64 here), as `build` defaults to.
const hostArch = (process.env.PROCESSOR_ARCHITEW6432 ?? process.env.PROCESSOR_ARCHITECTURE ?? '').toUpperCase() === 'ARM64' ? 'arm64' : 'x64'
// `build` writes ARM64 builds to windows/build/arm64/<config>.
const exe = join(app, 'windows', 'build', ...(hostArch === 'arm64' ? ['arm64'] : []), 'Debug', 'NitroUIExample.exe')
const probe = join(app, 'src', 'DevLoopProbe.tsx')
/** The record `start` keeps while its dev server runs (see devServerMarker.ts in desktop-tooling). */
const marker = join(app, '.nitro', 'windows', 'dev-server.json')
const { values } = parseArgs({ options: { out: { type: 'string' }, only: { type: 'string' } } })
const MODES = ['app', 'cli', 'launcher', 'exit'] as const
if (values.only !== undefined && !(MODES as readonly string[]).includes(values.only)) throw new Error(`--only takes ${MODES.join(', ')}, not ${values.only}`)
const runs = (mode: (typeof MODES)[number]) => values.only === undefined || values.only === mode
const out = values.out ?? join(app, '.nitro', 'windows', 'logs', 'dev-loop-test')
const acks = join(out, 'acks')
const summaryFile = join(out, 'summary.txt')
/** How many in-app checks each mode makes (see DevLoopTest.cpp): fewer means some were never reached. */
const EXPECTED_CHECKS: Record<string, number> = { app: 25, cli: 4, launcher: 9 }
/** How long each mode's app may run before it is stopped (the app gives up on itself after 7 minutes). */
const RUN_LIMIT_MINUTES: Record<string, number> = { app: 8, cli: 3, launcher: 8 }

const original = readFileSync(probe, 'utf8')
const V1 = "const PROBE_LABEL = 'Dev loop probe v1'"
if (!original.includes(V1)) throw new Error(`${probe} does not hold the line the test edits: ${V1}`)
const v2 = original.replace(V1, "const PROBE_LABEL = 'Dev loop probe v2'")
// A syntax error the dev server reports as a build error.
const broken = `${v2}\nexport const broken = ;\n`

const children = new Set<Subprocess>()
/** A stub dev server on loopback whose app.js answers a malformed build error; stopped on every exit path. */
let stub: ReturnType<typeof Bun.serve> | undefined
const results: string[] = []
let failed = false

/** Records a result, and appends it to summary.txt at once, so a run stopped from outside still leaves what it got to. */
function record(line: string): void {
  results.push(line)
  appendFileSync(summaryFile, `${line}\n`)
}

function fail(message: string): void {
  failed = true
  record(`FAIL ${message}`)
  console.error(`FAIL ${message}`)
}

function pass(message: string): void {
  record(`PASS ${message}`)
  console.log(`PASS ${message}`)
}

/** Ends `child` and everything it started (`bun x` starts the dev server as a grandchild). */
async function stop(child: Subprocess): Promise<void> {
  if (child.exitCode === null && child.signalCode === null) {
    spawnSync(['taskkill', '/PID', String(child.pid), '/T', '/F'], { stdout: 'ignore', stderr: 'ignore', windowsHide: true })
  }
  await child.exited
  children.delete(child)
}

/** Whether a process with this id runs. */
function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** `start` removes its marker when it exits, but not when it is ended with taskkill /F as here: remove ours. */
function removeStaleMarker(): void {
  try {
    const { pid } = JSON.parse(readFileSync(marker, 'utf8')) as { pid?: unknown }
    if (typeof pid === 'number' && !isRunning(pid)) rmSync(marker, { force: true })
  } catch {
    // No marker, or not one `start` wrote.
  }
}

async function cleanUp(): Promise<void> {
  stub?.stop(true)
  stub = undefined
  writeFileSync(probe, original)
  await Promise.all([...children].map(stop))
  removeStaleMarker()
  rmSync(acks, { recursive: true, force: true })
}

/** A loopback port nothing listens on right now. */
function freePort(): number {
  const listener = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
  const port = listener.port
  listener.stop(true)
  return port
}

async function until(what: string, check: () => Promise<boolean> | boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`Timed out after ${timeoutMs / 1000} s waiting for ${what}`)
    await Bun.sleep(100)
  }
}

/** Whether a dev server answers at `url`; a server that accepts the connection but never answers counts as not. */
async function answers(url: string): Promise<boolean> {
  try {
    return (await fetch(`${url}/client.js`, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(2000) })).ok
  } catch {
    return false
  }
}

let serverRun = 0
async function startServer(port: number): Promise<Subprocess> {
  serverRun += 1
  const log = Bun.file(join(out, `dev-server-${serverRun}.log`))
  const server = spawn(['bun', 'x', 'nitro-ui-windows', 'start', '--port', String(port)], {
    cwd: app,
    stdin: 'ignore',
    stdout: log,
    stderr: log,
    windowsHide: true,
  })
  children.add(server)
  // The first build takes a while on a slow runner.
  await until(`the dev server on port ${port}`, () => answers(`http://127.0.0.1:${port}`), 180_000)
  return server
}

/** Every socket on `port` is bound to 127.0.0.1, and the PC's other addresses are refused. */
async function checkLoopbackOnly(port: number): Promise<void> {
  const listing = spawnSync(
    ['powershell', '-NoProfile', '-NonInteractive', '-Command', `Get-NetTCPConnection -LocalPort ${port} -ErrorAction SilentlyContinue | ForEach-Object { $_.LocalAddress }`],
    { windowsHide: true },
  )
  const addresses = [...new Set(listing.stdout.toString().split(/\r?\n/).map((line) => line.trim()).filter(Boolean))]
  if (addresses.length > 0 && addresses.every((address) => address === '127.0.0.1')) pass(`dev server: its sockets are bound to 127.0.0.1 only (${addresses.join(', ')})`)
  else fail(`dev server: sockets on port ${port} are bound to ${addresses.join(', ') || 'nothing found'}`)
  const others = Object.values(networkInterfaces())
    .flat()
    .filter((entry) => entry !== undefined && !entry.internal && !entry.address.startsWith('fe80'))
    .map((entry) => (entry!.family === 'IPv6' ? `[${entry!.address}]` : entry!.address))
  const reached: string[] = []
  for (const address of [...others, '[::1]']) {
    if (await answers(`http://${address}:${port}`)) reached.push(address)
  }
  if (reached.length === 0) pass(`dev server: not reachable through ::1 or the PC's ${others.length} other addresses`)
  else fail(`dev server: reachable through ${reached.join(', ')}`)
}

interface AppRun {
  exitCode: number
  lines: string[]
}

/** The Debug app with `args`, launched directly. */
const direct = (...args: string[]) => [exe, ...args, '-NitroUITestRun', 'YES']

/** Runs `command` (which launches the Debug app), answering the app's requests through `onRequest`. */
async function runApp(name: string, command: string[], mode: string, serverURL: string, onRequest: (action: string) => Promise<void>, extraEnv: Record<string, string> = {}): Promise<AppRun> {
  rmSync(acks, { recursive: true, force: true })
  mkdirSync(acks, { recursive: true })
  const child = spawn(command, {
    cwd: app,
    env: { ...process.env, NITRO_WINDOWS_DEV_TEST: mode, NITRO_WINDOWS_DEV_TEST_DIR: acks, NITRO_WINDOWS_DEV_TEST_SERVER: serverURL, ...extraEnv },
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: Bun.file(join(out, `${name}.err.log`)),
  })
  children.add(child)
  const lines: string[] = []
  const limit = RUN_LIMIT_MINUTES[name]!
  const timeout = setTimeout(() => {
    fail(`${name}: the app did not exit within ${limit} minutes`)
    void stop(child)
  }, limit * 60_000)
  let pending = Promise.resolve()
  const decoder = new TextDecoder()
  let buffered = ''
  for await (const chunk of child.stdout as ReadableStream<Uint8Array>) {
    buffered += decoder.decode(chunk, { stream: true })
    const parts = buffered.split(/\r?\n/)
    buffered = parts.pop() ?? ''
    for (const line of parts) {
      lines.push(line)
      console.log(`  ${line}`)
      const request = /^NITRO_DEV_TEST_REQUEST (\d+) (.+)$/.exec(line)
      if (request !== null) {
        const [, number, action] = request
        // In order, one at a time: the app waits for each acknowledgement before it asks for the next.
        pending = pending.then(async () => {
          try {
            await onRequest(action!)
            writeFileSync(join(acks, `ack-${number}`), 'done')
          } catch (error) {
            fail(`${name}: request "${action}": ${error instanceof Error ? error.message : String(error)}`)
          }
        })
      }
    }
  }
  const exitCode = await child.exited
  clearTimeout(timeout)
  children.delete(child)
  await pending
  writeFileSync(join(out, `${name}.log`), lines.join('\n'))
  return { exitCode, lines }
}

/** The app's own verdict and the host's teardown counters. */
function checkRun(name: string, run: AppRun): void {
  for (const line of run.lines.filter((candidate) => candidate.startsWith('DEV_TEST FAIL'))) fail(`${name}: ${line.slice('DEV_TEST FAIL '.length)}`)
  const summary = run.lines.find((line) => line.startsWith('DEV_TEST_SUMMARY'))
  const teardown = run.lines.find((line) => line.startsWith('DEV_TEST_TEARDOWN'))
  const destroyed = run.lines.find((line) => line.startsWith('NITRO_RUNTIME_DESTROYED'))
  const expected = EXPECTED_CHECKS[name]
  const passed = /^DEV_TEST_SUMMARY passed=(\d+) failed=0 skipped=0$/.exec(summary ?? '')
  // The checks the app planned (DEV_TEST_PLAN) that reported nothing: where a run that stopped short got to.
  const plan = run.lines.filter((line) => line.startsWith('DEV_TEST_PLAN ')).map((line) => line.slice('DEV_TEST_PLAN '.length))
  // A check's name has colons of its own: matched as a whole, with the ": " before its detail.
  const missing = plan.filter((check) => !run.lines.some((line) => line.startsWith(`DEV_TEST PASS ${check}: `) || line.startsWith(`DEV_TEST FAIL ${check}: `)))
  const missingText = missing.length === 0 ? '' : `; never reported: ${missing.join(' | ')}`
  if (plan.length !== expected) fail(`${name}: the app planned ${plan.length} in-app checks where ${expected} were expected${missingText}`)
  if (passed === null) fail(`${name}: ${summary ?? 'no DEV_TEST_SUMMARY'}${missingText}`)
  else if (Number(passed[1]) !== expected) fail(`${name}: ${passed[1]} in-app checks passed where ${expected} were expected${missingText}`)
  else pass(`${name}: ${passed[1]} in-app checks passed, 0 failed, 0 skipped`)
  if (teardown !== 'DEV_TEST_TEARDOWN failed=0') fail(`${name}: ${teardown ?? 'no DEV_TEST_TEARDOWN'}`)
  if (destroyed === undefined || !/released_off_ui_thread=0 leaked=0 live_views=0 layout_requests=0$/.test(destroyed)) fail(`${name}: ${destroyed ?? 'no NITRO_RUNTIME_DESTROYED'}`)
  else pass(`${name}: ${destroyed.replace('NITRO_RUNTIME_DESTROYED ', 'teardown ')}`)
  if (run.exitCode !== 0) fail(`${name}: the app exited with ${run.exitCode}`)
}

async function main(): Promise<void> {
  if (!existsSync(exe)) throw new Error(`${exe} is missing: run \`bun run build\` first.`)
  writeFileSync(probe, original)
  const port = freePort()
  const serverURL = `http://127.0.0.1:${port}`
  let server = await startServer(port)
  await checkLoopbackOnly(port)

  if (runs('app')) await appMode(serverURL, port, () => server, (next) => (server = next))
  if (runs('cli')) await cliMode(serverURL)
  if (runs('launcher')) await launcherMode(serverURL)
  if (runs('exit')) await exitMode(serverURL)
  await stop(server)
}

async function appMode(serverURL: string, port: number, current: () => Subprocess, replace: (next: Subprocess) => void): Promise<void> {
  const appRun = await runApp('app', direct('-NitroUIDevServerURL', serverURL), 'app', serverURL, async (action) => {
    if (action === 'edit-probe v2' || action === 'restore-probe v2') writeFileSync(probe, v2)
    else if (action === 'edit-probe v1') writeFileSync(probe, original)
    else if (action === 'break-probe') writeFileSync(probe, broken)
    else if (action === 'stop-server') {
      await stop(current())
      await until('the dev server to stop', async () => !(await answers(serverURL)), 30_000)
    } else if (action === 'start-server') replace(await startServer(port))
    else throw new Error(`unknown request "${action}"`)
  })
  checkRun('app', appRun)
  writeFileSync(probe, original)
}

/**
 * The app launched the way a developer launches it: `nitro-ui-windows run --attach --server <host:port>`, which streams the
 * app's log. Covers run's server check and arguments, and that it recognises the server as this app's `start`. Not
 * covered: the `d` key (the dev server reads keys only from a terminal), a detached run, and start printing the log.
 */
async function cliMode(serverURL: string): Promise<void> {
  // Without its scheme, as a developer may type it: run reads it as http, as the app does, and passes it on whole.
  const written = serverURL.replace(/^http:\/\//, '')
  const command = ['bun', 'x', 'nitro-ui-windows', 'run', '--skip-build', '--attach', '--server', written, '--', '-NitroUITestRun', 'YES']
  const cliRun = await runApp('cli', command, 'cli', serverURL, async (action) => {
    throw new Error(`unknown request "${action}"`)
  })
  checkRun('cli', cliRun)
  const output = [...cliRun.lines, readFileSync(join(out, 'cli.err.log'), 'utf8')].join('\n')
  if (/wasn't started by/.test(output)) fail("cli: run took the test's dev server for someone else's")
  else if (!cliRun.lines.some((line) => line.startsWith('Launched ') && line.includes(', following '))) fail('cli: run did not say it launched and follows the app')
  else pass(`cli: run took ${written} as ${serverURL}, recognised the dev server as this app's start, launched the app and followed its log`)
}

async function launcherMode(serverURL: string): Promise<void> {
  // A port nothing listens on: the launcher shows, and the app connects to the real server from it.
  const closed = freePort()
  // A dev client that does nothing, and a build error whose fields are of the wrong types.
  stub = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname
      if (path === '/client.js') return new Response('// A dev client that does nothing.\n', { headers: { 'Content-Type': 'application/javascript' } })
      // After a moment, for the app's loading indicator to show.
      if (path === '/app.js') return Bun.sleep(2000).then(() => Response.json({ title: 42, message: null }, { status: 500 }))
      return new Response('Not found', { status: 404 })
    },
  })
  const launcherRun = await runApp(
    'launcher',
    direct('-NitroUIDevServerURL', `http://127.0.0.1:${closed}`),
    'launcher',
    serverURL,
    async (action) => {
      throw new Error(`unknown request "${action}"`)
    },
    { NITRO_WINDOWS_DEV_TEST_STUB_SERVER: `http://127.0.0.1:${stub.port}` },
  )
  stub.stop(true)
  stub = undefined
  checkRun('launcher', launcherRun)
}

/** The exit code the exit mode asks the app for: neither a pass (0) nor a failed check (2) nor a crash. */
const PROBE_EXIT_CODE = 7
/** What the exit mode's app runs may take together; each one exits in seconds, and may take 2 minutes. */
const EXIT_MODE_MINUTES = 6

/** Lines of `lines` that start with `prefix`. */
const counted = (lines: string[], prefix: string) => lines.filter((line) => line.startsWith(prefix)).length

interface ExitCase {
  name: string
  /** NITRO_WINDOWS_EXIT_PROBE's place (see windows/native/ExitProbe.cpp). */
  where: string
  devServer: boolean
  /** What else the run's output and its stderr must hold: a problem for each thing they lack. */
  problems: (lines: string[], errors: string) => string[]
  passed: string
}

/** The app exits from its bundle's top level or its root callback: the call returns to JS, and no window shows. */
const fromTopLevel = (lines: string[]) => [
  lines.some((line) => line.startsWith('NITRO_EXIT_PROBE exit(')) ? '' : 'the bundle never called the probe',
  lines.includes('NITRO_EXIT_PROBE AppHost::exit returned') ? '' : 'AppHost::exit did not return to JS',
  lines.some((line) => line.startsWith('NITRO_LAUNCHED')) ? 'the root window was launched' : '',
]

/** The same, and the bundle throws after the call: the exit's code stands, and no launch error is reported. */
const throwsAfter = (lines: string[], errors: string) => [
  lines.some((line) => line.startsWith('NITRO_EXIT_PROBE exit(')) ? '' : 'the bundle never called the probe',
  lines.some((line) => line.startsWith('NITRO_HOST an error after AppHost::exit, which goes on: ')) ? '' : 'no note of the error after the exit',
  errors.includes('NITRO_LAUNCH_ERROR') ? 'a launch error was reported' : '',
  lines.some((line) => line.startsWith('NITRO_LAUNCHED')) ? 'the root window was launched' : '',
]

/** The app exits during the reload its bundle asked for: the probe's line says where, and no second runtime runs. */
const afterReload = (where: string, missing: string) => (lines: string[]) => [
  lines.some((line) => line.startsWith('NITRO_EXIT_PROBE exit(') && line.includes(where)) ? '' : missing,
  counted(lines, 'NITRO_LAUNCHED') === 1 ? '' : `${counted(lines, 'NITRO_LAUNCHED')} launches where only the first was expected`,
  counted(lines, 'NITRO_HOST bundle=') === 1 ? '' : `the bundle was loaded ${counted(lines, 'NITRO_HOST bundle=')} times`,
  lines.includes('NITRO_EXIT_PROBE the bundle ran again after the exit') ? 'the bundle ran again after the exit' : '',
]

const EXIT_CASES: ExitCase[] = [
  { name: 'exit (bundled JS)', where: 'top', devServer: false, problems: fromTopLevel, passed: "AppHost::exit from the bundle's top level returned and showed no window" },
  { name: 'exit (dev server)', where: 'top', devServer: true, problems: fromTopLevel, passed: "AppHost::exit from the bundle's top level returned and showed no window" },
  { name: 'exit, then a throw (bundled JS)', where: 'throw', devServer: false, problems: throwsAfter, passed: 'an error after AppHost::exit was noted, not reported' },
  { name: 'exit, then a throw (dev server)', where: 'throw', devServer: true, problems: throwsAfter, passed: 'an error after AppHost::exit was noted, not reported' },
  {
    name: 'exit from an onStarted hook (bundled JS)',
    where: 'started',
    devServer: false,
    problems: (lines) => [
      lines.includes(`NITRO_EXIT_PROBE exit(${PROBE_EXIT_CODE}) from an onStarted hook`) ? '' : 'the hook never called AppHost::exit',
      lines.some((line) => line.startsWith('NITRO_HOST bundle=')) ? 'the bundle was loaded' : '',
      lines.some((line) => line.startsWith('NITRO_LAUNCHED')) ? 'the root window was launched' : '',
    ],
    passed: 'AppHost::exit from an onStarted hook ran no bundle',
  },
  { name: 'exit from the root callback (bundled JS)', where: 'root', devServer: false, problems: fromTopLevel, passed: 'AppHost::exit from the root callback returned and showed no window' },
  { name: 'exit from the root callback (dev server)', where: 'root', devServer: true, problems: fromTopLevel, passed: 'AppHost::exit from the root callback returned and showed no window' },
  {
    name: 'exit during a reload (bundled JS)',
    where: 'reload',
    devServer: false,
    problems: afterReload("from a task the reload's teardown queued", 'the reload never queued the exit'),
    passed: 'AppHost::exit between a reload and its queued launch ran no new runtime',
  },
  {
    name: "exit from a reload's teardown hook (bundled JS)",
    where: 'hook',
    devServer: false,
    problems: afterReload("from the reload's teardown hook", 'the teardown hook never called AppHost::exit'),
    passed: "AppHost::exit from inside a reload's teardown, the root window still there, ran no new runtime",
  },
  {
    name: "exit from a reload's teardown hook (dev server)",
    where: 'hook',
    devServer: true,
    problems: afterReload("from the reload's teardown hook", 'the teardown hook never called AppHost::exit'),
    passed: "AppHost::exit from inside the dev loader's teardown for a reload ran no new runtime",
  },
  {
    name: "exit from a reload's teardown hook, and a later teardown hook throws (bundled JS)",
    where: 'hookthrow',
    devServer: false,
    problems: (lines, errors) => [
      lines.includes('NITRO_EXIT_PROBE a later teardown hook throws') ? '' : 'the later teardown hook never threw',
      ...afterReload("from the reload's teardown hook", 'the teardown hook never called AppHost::exit')(lines),
      // The teardown runs each hook in its own try and reports what one throws (GlobalErrorHandler, on stderr in Debug):
      // noted, and neither a failed launch nor a failed reload.
      errors.includes('A native callback threw an error: [exitProbe] a teardown hook after the exit throws') ? '' : 'no note of the error the hook threw',
      errors.includes('NITRO_LAUNCH_ERROR') ? 'a launch error was reported' : '',
      errors.includes('NITRO_RELOAD_ERROR') ? 'a reload error was reported' : '',
    ],
    passed: 'the exit asked for in a teardown hook stood when a later teardown hook threw',
  },
  {
    name: 'exit from the teardown hook of a reload that fails to download (dev server)',
    where: 'hookfail',
    devServer: true,
    problems: (lines) => [
      lines.includes('NITRO_EXIT_PROBE the reload goes to a server that is not there') ? '' : 'the reload was not sent to the closed port',
      ...afterReload("from the reload's teardown hook", 'the teardown hook never called AppHost::exit')(lines),
    ],
    passed: 'AppHost::exit from the teardown of a failed load showed no launcher and ran no new runtime',
  },
  ...([true, false] as const).map(
    (devServer): ExitCase => ({
      name: `exit from an onLaunched hook (${devServer ? 'dev server' : 'bundled JS'})`,
      where: 'launched',
      devServer: devServer,
      problems: (lines) => [
        lines.includes(`NITRO_EXIT_PROBE exit(${PROBE_EXIT_CODE}) from an onLaunched hook`) ? '' : 'the hook never called AppHost::exit',
        counted(lines, 'NITRO_LAUNCHED') === 1 ? '' : `${counted(lines, 'NITRO_LAUNCHED')} launches where one was expected`,
      ],
      passed: 'AppHost::exit from an onLaunched hook was not taken as a load',
    }),
  ),
]

/**
 * The app calls `AppHost::exit` where NITRO_WINDOWS_EXIT_PROBE says (see windows/native/ExitProbe.cpp): from its
 * bundle's top level, before the root window exists, as a single-instance check would, and again with code after the
 * call that throws; from the root callback; with the bundled JS (the host's launch) and from the dev server (the dev
 * loader's run); from an onStarted hook and an onLaunched hook; while a reload's launch waits in the queue; and from
 * inside a reload's teardown, with the bundled JS and from the dev server, there also in a reload whose download fails
 * and, with the bundled JS, with a later teardown hook that throws.
 * Each run exits with the code asked for after a whole teardown.
 */
async function exitMode(serverURL: string): Promise<void> {
  const deadline = Date.now() + EXIT_MODE_MINUTES * 60_000
  for (const exitCase of EXIT_CASES) {
    const { name } = exitCase
    const limit = Math.min(120_000, deadline - Date.now())
    if (limit <= 0) {
      fail(`${name}: not run, the exit mode's ${EXIT_MODE_MINUTES} minutes were used up`)
      continue
    }
    const command = exitCase.devServer
      ? [exe, '-NitroUIDevServerURL', serverURL, '-NitroUITestRun', 'YES']
      : [exe, '-NitroUINoDevServer', 'YES', '-NitroUITestRun', 'YES']
    const file = name.replace(/[^a-z]+/g, '-')
    const child = spawn(command, {
      cwd: app,
      env: { ...process.env, NITRO_WINDOWS_EXIT_PROBE: `${PROBE_EXIT_CODE} ${exitCase.where}` },
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: Bun.file(join(out, `${file}.err.log`)),
    })
    children.add(child)
    const timeout = setTimeout(() => {
      fail(`${name}: the app did not exit within ${Math.round(limit / 1000)} s`)
      void stop(child)
    }, limit)
    const text = await new Response(child.stdout as ReadableStream<Uint8Array>).text()
    const exitCode = await child.exited
    clearTimeout(timeout)
    children.delete(child)
    writeFileSync(join(out, `${file}.log`), text)
    const lines = text.split(/\r?\n/)
    const errors = existsSync(join(out, `${file}.err.log`)) ? readFileSync(join(out, `${file}.err.log`), 'utf8') : ''
    const destroyed = lines.find((line) => line.startsWith('NITRO_RUNTIME_DESTROYED'))
    const problems = [
      exitCode === PROBE_EXIT_CODE ? '' : `exited with ${exitCode}`,
      lines.includes(`NITRO_EXIT code=${PROBE_EXIT_CODE} undelivered_ui_tasks=0`) ? '' : 'no NITRO_EXIT line with its code',
      ...exitCase.problems(lines, errors),
      // The dev loader takes no load as done once the app exits (no build error sheet, nothing remembered or saved). A
      // load before the exit (the first one, in the reload cases) is one.
      lines.slice(Math.max(0, lines.findIndex((line) => line.startsWith('NITRO_EXIT_PROBE exit(')))).some((line) => line.startsWith('NITRO_DEV_LOADED'))
        ? 'the dev loader took the load as done after the exit'
        : '',
      // Nor does a launcher window open between the exit and its teardown (the loading indicator's, after 400 ms).
      !exitCase.devServer || lines.includes('NITRO_DEV_LAUNCHER_AFTER_EXIT 0')
        ? ''
        : (lines.find((line) => line.startsWith('NITRO_DEV_LAUNCHER_AFTER_EXIT')) ?? 'no NITRO_DEV_LAUNCHER_AFTER_EXIT line'),
      destroyed !== undefined && /released_off_ui_thread=0 leaked=0 live_views=0 layout_requests=0$/.test(destroyed) ? '' : (destroyed ?? 'no NITRO_RUNTIME_DESTROYED'),
    ].filter(Boolean)
    if (problems.length === 0) pass(`${name}: ${exitCase.passed}, and exited with ${PROBE_EXIT_CODE}; ${destroyed!.replace('NITRO_RUNTIME_DESTROYED ', 'teardown ')}`)
    else fail(`${name}: ${problems.join('; ')}`)
  }
}

const interrupted = () => {
  void cleanUp().then(() => process.exit(130))
}
process.on('SIGINT', interrupted)
process.on('SIGTERM', interrupted)

mkdirSync(out, { recursive: true })
writeFileSync(summaryFile, '')
try {
  await main()
} catch (error) {
  fail(error instanceof Error ? error.message : String(error))
} finally {
  await cleanUp()
}
const passedCount = results.filter((line) => line.startsWith('PASS')).length
const verdict = `DEV_LOOP_TEST ${failed ? 'failed' : 'passed'}: ${passedCount} passed, ${results.length - passedCount} failed`
appendFileSync(summaryFile, `${verdict}\n`)
console.log(verdict)
process.exit(failed ? 1 : 0)
