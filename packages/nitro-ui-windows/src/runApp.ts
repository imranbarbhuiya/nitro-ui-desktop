import { spawn } from 'node:child_process'
import { closeSync, openSync, rmSync } from 'node:fs'
import { mkdir, open } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { isDesktopDevServer } from '#tooling/devServerMarker'
import { DEFAULT_DEV_SERVER_PORT } from '#tooling/devServerPort'
import { displayPath, fileExists } from '#tooling/files'
import { FORWARDED_SIGNALS, forwardSignals, runCapture } from '#tooling/run'
import { hostArch, runsOn } from './arch'
import { buildWindows, configurationName, executablePath, type BuildArch, type BuildConfiguration } from './build'
import { readWindowsConfig } from './config'
import { sameWindowsPath } from './paths'
import { STAGE_DIRECTORY } from './prepare'
import { devServerURL } from './startKeys'

export interface RunOptions {
  root: string
  release: boolean
  arch?: BuildArch
  jobs?: number
  attach: boolean
  buildOnly: boolean
  skipBuild: boolean
  /** Debug only: the dev server the app loads its JS from (default: `NITRO_DEV_SERVER_URL`, then 127.0.0.1:8081). */
  serverURL?: string
  /** Debug only: run the JS bundled into the build instead of loading it from a dev server. */
  noDevServer?: boolean
  appArgs: string[]
  /** Replaces the app's `.env` files. */
  envFile?: string
  verbose?: boolean
}

/** The dev server URL a Debug `run` uses: `--server`, else `NITRO_DEV_SERVER_URL`, else `start`'s default. */
export function effectiveServerURL(serverURL: string | undefined, env: Record<string, string | undefined>): string {
  const url = serverURL ?? env.NITRO_DEV_SERVER_URL
  return url === undefined || url === '' ? devServerURL(DEFAULT_DEV_SERVER_PORT) : url
}

/**
 * A dev server address the app's dev loader accepts (`serverURL` in nitro-ui-dev's DevHttp.cpp): an http or https URL
 * with a host and at most a port of 1 to 5 digits, and optionally a path the server's files are under, with or without
 * a trailing slash. Without a scheme it is http, as the app reads it (`127.0.0.1:8081`). Not one with a user name or
 * password (`http://127.0.0.1:8081@other.example` is other.example), a query or a fragment, even an empty one: the app
 * joins its scripts' paths to the address. Nor one with a backslash, a space or a control character anywhere, which
 * `new URL` would read as something else (`http:\\127.0.0.1` as `http://127.0.0.1`), nor a host validHost refuses. An `@`
 * in the path comes back as `%40`.
 */
export function parseServerURL(serverURL: string): URL {
  const shown = redactServerURL(serverURL)
  const invalid = () => new Error(`Invalid dev server URL "${shown}". Pass an http URL such as --server ${devServerURL(DEFAULT_DEV_SERVER_PORT)}.`)
  // Trimmed of what the app trims, and http when it names no scheme.
  const trimmed = serverURL.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '')
  const written = trimmed.includes('://') ? trimmed : `http://${trimmed}`
  // As written, not as parsed: `new URL` drops an empty query or fragment and an empty user name.
  const authority = /^https?:\/\/([^/]*)/i.exec(written)?.[1]
  if (authority === undefined) throw invalid()
  if (authority.includes('@') || /[?#]/.test(written)) {
    throw new Error(
      `Invalid dev server URL "${shown}": a server address has no user name, password, query or fragment. ` +
        `Pass one such as --server ${devServerURL(DEFAULT_DEV_SERVER_PORT)}.`,
    )
  }
  const hostAndPort = /^(\[[^[\]]+\]|[^:[\]]+)(?::(\d{1,5}))?$/.exec(authority)
  if (hostAndPort === null || /[\\\x00-\x20\x7f]/.test(written) || Number(hostAndPort[2] ?? 0) > 65535 || !validHost(hostAndPort[1]!)) throw invalid()
  let url: URL
  try {
    url = new URL(written)
  } catch {
    throw invalid()
  }
  if (url.hostname === '' || url.username !== '' || url.password !== '') throw invalid()
  // An @ in the path as %40, as the app stores it: one form to store, pass and copy. redactServerURL takes %40 for an @,
  // so a path that may be a password (`http://admin:1234/secret@host:7000`) is still hidden when printed.
  url.pathname = url.pathname.replaceAll('@', '%40')
  return url
}

/**
 * `http://` or `https://` at the very start of an address. No other word before `://` is a scheme here: in
 * `admin://secret/x@host` it is a user name, and the password starts at the `//`.
 */
const SCHEME_PREFIX = /^https?:\/\//i
/** A host the way an address names one (a name, an IPv4 address or an IPv6 address in brackets), maybe with a port. */
const PLAIN_AUTHORITY = /^(\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9._-]+)(:\d{1,5})?$/

/**
 * `serverURL` to print, with whatever may be a user name and password as `***`: `http://user:secret@host:7000` shows
 * as `http://***@host:7000`. What may hold them is the text after `http://` or `https://` at the start (or a leading `//`, or from the
 * start when there is neither) up to the last `@`. A `%40` counts as an `@`: parseServerURL and the app store an `@` in
 * the path as one, and `http://admin:1234/secret@host:7000` must still print as `http://admin:1234/***`.
 * - With no `@` there, the address is printed as it is.
 * - An `@` before the first `/`, `?` or `#` is in the authority: everything before it goes.
 * - An `@` after one, when the text before that delimiter is a plain host and port: the host, the port and the
 *   delimiter are printed and the rest goes, as in `http://127.0.0.1:99999/***`, so the port can still be fixed. That
 *   text may also be a user name and a password of 1 to 5 digits ending at the delimiter (`http://admin:1234#…`):
 *   then the user name shows, and of the password those digits and the delimiter after them, six characters at most.
 * - Otherwise the delimiter is in the password (`user:pa/ss@host`, `user:pass://word@host`, `user://word/x@host`), and everything up to the
 *   last `@` goes.
 * Every message that names a dev server address prints it through this, accepted addresses included.
 */
export function redactServerURL(serverURL: string): string {
  const prefix = SCHEME_PREFIX.exec(serverURL)?.[0] ?? (serverURL.startsWith('//') ? '//' : '')
  const rest = serverURL.slice(prefix.length)
  const at = Math.max(rest.lastIndexOf('@'), rest.lastIndexOf('%40'))
  if (at === -1) return serverURL
  const delimiter = rest.search(/[/?#]/)
  if (delimiter !== -1 && delimiter < at && PLAIN_AUTHORITY.test(rest.slice(0, delimiter))) return `${prefix}${rest.slice(0, delimiter + 1)}***`
  return `${prefix}***${rest.slice(at)}`
}

/**
 * A host as the app takes it (validHost in nitro-ui-dev's DevHttp.cpp): a name of ASCII letters, digits, '-', '.' and
 * '_', or an IPv6 address in brackets. A name whose last label is a number is an IPv4 address to `new URL` (`8081` is
 * 0.0.31.145, `127.1` is 127.0.0.1) and to Windows: only four decimal numbers of 0 to 255, which both read the same,
 * are taken.
 */
function validHost(host: string): boolean {
  if (host.startsWith('[')) return /^\[[0-9A-Fa-f:.]+\]$/.test(host)
  if (!/^[A-Za-z0-9._-]+$/.test(host)) return false
  const last = host.replace(/\.$/, '').split('.').pop() ?? ''
  if (!/^(\d+|0[xX][0-9A-Fa-f]*)$/.test(last)) return true
  const octet = '(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)'
  return new RegExp(`^${octet}(\\.${octet}){3}$`).test(host)
}

/** The URL of the dev server's `path`, joined as the app joins it: under the address's own path, if it has one. */
export function serverFileURL(serverURL: string, path: string): URL {
  return new URL(`${parseServerURL(serverURL).href.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`)
}

/**
 * `serverURL` as `run` probes it and gives it to the app: parsed as the app parses it (parseServerURL), without a
 * trailing slash. `new URL` alone reads `127.0.0.1:8081` as nothing and `localhost:8081` as a scheme with no host.
 */
export function normalizedServerURL(serverURL: string): string {
  return parseServerURL(serverURL).href.replace(/\/+$/, '')
}

/** A scheme or a port: what makes an argument read as a dev server address given without --server. */
const ADDRESS_LIKE = /^[a-z][a-z0-9+.-]*:\/\/|:\d/i

/**
 * The error for arguments a command does not take, each printed redacted (redactServerURL). For run and windows, one that
 * reads as a dev server address given without --server adds how to pass it: with the command, the address as `run`
 * would take it (normalizedServerURL), when `run` takes it and it has no `@` or `%40` (which may end a user name and
 * password, or a password in the path: `http://admin:1234/secret@host:7000`); else without one.
 */
export function unexpectedArguments(command: string, extra: readonly string[]): string {
  let address: string | undefined
  const shown = extra.map((argument) => {
    if (ADDRESS_LIKE.test(argument) && !/@|%40/.test(argument)) {
      try {
        address ??= normalizedServerURL(argument)
      } catch {
        // Refused by run: no command to suggest.
      }
    }
    return redactServerURL(argument)
  })
  const message = `Unexpected argument for ${command}: ${shown.join(' ')}.`
  if ((command !== 'run' && command !== 'windows') || !extra.some((argument) => ADDRESS_LIKE.test(argument))) return message
  return address === undefined
    ? `${message} A dev server address goes after --server.`
    : `${message} A dev server address goes after --server: \`nitro-ui-windows ${command} --server ${address}\`.`
}

/**
 * Before a Debug launch: fails unless a dev server answers at `serverURL`, and warns when it is not this app's `start`.
 * Returns the address normalised (normalizedServerURL), which the probe, the check and the app all use. `isDesktop` is
 * for the tests.
 */
export async function checkDevServer(root: string, serverURL: string, isDesktop: typeof isDesktopDevServer = isDesktopDevServer): Promise<string> {
  const url = normalizedServerURL(serverURL)
  await assertDevServerReachable(url, () => isDesktop(root, 'windows', url))
  if ((await isDesktop(root, 'windows', url)) === false) {
    console.warn(
      `The dev server at ${redactServerURL(url)} wasn't started by \`nitro-ui-windows start\` for this app. ` +
      "If it is `nitro-ui start`, it serves the iOS bundle: `Platform.OS` is 'ios' and desktop APIs throw. " +
      'Run `nitro-ui-windows start` on its own port instead (see --port and --server).',
    )
  }
  return url
}

/**
 * Fails unless a dev server answers at `serverURL`. `starting` says whether this app's own `start` is running on that
 * port, so a server that has not begun to listen yet is told apart from one that is not there.
 */
export async function assertDevServerReachable(serverURL: string, starting: () => Promise<boolean | undefined> = async () => false): Promise<void> {
  const probeURL = serverFileURL(serverURL, 'client.js')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 1500)
  try {
    const response = await fetch(probeURL, { method: 'HEAD', signal: controller.signal, redirect: 'manual' })
    if (response.ok || response.status === 405) return
    throw new Error(`HTTP ${response.status}`)
  } catch {
    if ((await starting()) === true) {
      throw new Error(`The dev server at ${redactServerURL(serverURL)} is still starting. Run this again once \`nitro-ui-windows start\` prints its address.`)
    }
    throw new Error(
      `Dev server is not running at ${redactServerURL(serverURL)}. Start it with \`nitro-ui-windows start\`, ` +
      'pass `--server <url>` if it runs elsewhere, or pass `--no-dev-server` to run the JS bundled into the build.',
    )
  } finally {
    clearTimeout(timer)
  }
}

/** The app's arguments: in Debug, the dev server to load from (or none), then the ones given after `--`. */
export function launchArguments(options: { release: boolean; noDevServer?: boolean; serverURL: string; appArgs: readonly string[] }): string[] {
  const args: string[] = []
  if (options.release === false) {
    if (options.noDevServer === true) args.push('-NitroUINoDevServer', 'YES')
    else args.push('-NitroUIDevServerURL', options.serverURL)
  }
  return [...args, ...options.appArgs]
}

/**
 * Opens a new, empty app log at `path` for writing. The old one is deleted first rather than truncated, so a new file
 * (a new file ID) tells `start`'s follower to read from the beginning even when the new log has already outgrown the
 * old one by the time it looks. When the old log cannot be deleted it is truncated.
 */
export function openFreshLog(path: string): number {
  try {
    rmSync(path, { force: true })
  } catch {
    // Truncated below.
  }
  return openSync(path, 'w')
}

/** `.nitro/windows/logs/<debug|release>.log`: the app's stdout and stderr from the last `run`. */
export function appLogPath(root: string, configuration: BuildConfiguration): string {
  return join(root, STAGE_DIRECTORY, 'logs', `${configuration.toLowerCase()}.log`)
}

/** `ProcessId|ExecutablePath` lines, as `runningInstances` prints them from `Get-CimInstance Win32_Process`. */
export function parseProcessList(output: string): { pid: number; path: string }[] {
  return output
    .split(/\r?\n/)
    .map((line) => {
      const separator = line.indexOf('|')
      if (separator <= 0) return undefined
      const pid = Number(line.slice(0, separator).trim())
      const path = line.slice(separator + 1).trim()
      return Number.isInteger(pid) && pid > 0 && path !== '' ? { pid: pid, path: path } : undefined
    })
    .filter((entry) => entry !== undefined)
}

/** The processes running `executable` (compared as Windows paths: case-insensitive, either slash). */
export function instancesOf(executable: string, processes: readonly { pid: number; path: string }[]): number[] {
  return processes.filter((process) => sameWindowsPath(process.path, executable)).map((process) => process.pid)
}

async function runningInstances(executable: string): Promise<number[]> {
  const result = await runCapture(
    ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process -Property ProcessId,ExecutablePath | ForEach-Object { "$($_.ProcessId)|$($_.ExecutablePath)" }'],
    { cwd: tmpdir() },
  )
  if (result.exitCode !== 0) throw new Error(`Listing processes failed: ${result.stderr.trim()}`)
  return instancesOf(executable, parseProcessList(result.stdout))
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function waitForExit(pids: readonly number[], milliseconds: number): Promise<number[]> {
  const deadline = Date.now() + milliseconds
  let remaining = pids.filter(isRunning)
  while (remaining.length > 0 && Date.now() < deadline) {
    await Bun.sleep(100)
    remaining = remaining.filter(isRunning)
  }
  return remaining
}

/**
 * Stops every running instance of `executable` before launching it again: `taskkill` (which asks windowed apps to close)
 * first, then `taskkill /F` for whatever is still running after 3 seconds.
 */
export async function stopRunningInstances(executable: string): Promise<number[]> {
  const pids = await runningInstances(executable)
  if (pids.length === 0) return []
  for (const pid of pids) await runCapture(['taskkill', '/PID', String(pid)], { cwd: tmpdir() })
  const stubborn = await waitForExit(pids, 3000)
  for (const pid of stubborn) await runCapture(['taskkill', '/PID', String(pid), '/T', '/F'], { cwd: tmpdir() })
  const left = await waitForExit(stubborn, 3000)
  if (left.length > 0) throw new Error(`Could not stop the running ${displayPath(executable)} (pid ${left.join(', ')}).`)
  return pids
}

/** Prints what is appended to `path` until `done` resolves, then whatever is left. */
export async function followFile(path: string, done: Promise<unknown>, write: (text: string) => void = (text) => process.stdout.write(text)): Promise<void> {
  const file = await open(path, 'r')
  const decoder = new TextDecoder()
  const buffer = Buffer.alloc(64 * 1024)
  let position = 0
  let finished = false
  void done.finally(() => {
    finished = true
  })
  try {
    for (;;) {
      const wasFinished = finished
      for (;;) {
        const { bytesRead } = await file.read(buffer, 0, buffer.length, position)
        if (bytesRead === 0) break
        position += bytesRead
        write(decoder.decode(buffer.subarray(0, bytesRead), { stream: true }))
      }
      if (wasFinished) break
      await Bun.sleep(100)
    }
    const rest = decoder.decode()
    if (rest !== '') write(rest)
  } finally {
    await file.close()
  }
}

/**
 * Ctrl+C already reaches the attached app through the console it shares with the CLI, and the app shuts its runtime
 * down on it. Bun's `kill()` on Windows is TerminateProcess, which would cut that short, so instead of forwarding the
 * signal this keeps the CLI waiting for the app, and force-stops the app if it's still running 5 seconds later.
 */
export function awaitConsoleStop(pid: number): () => void {
  let forceStop: ReturnType<typeof setTimeout> | undefined
  const handler = (): void => {
    forceStop ??= setTimeout(() => void runCapture(['taskkill', '/PID', String(pid), '/T', '/F'], { cwd: tmpdir() }), 5000)
  }
  for (const signal of FORWARDED_SIGNALS) process.on(signal, handler)
  return () => {
    clearTimeout(forceStop)
    for (const signal of FORWARDED_SIGNALS) process.off(signal, handler)
  }
}

async function stopInstances(executable: string): Promise<void> {
  const stopped = await stopRunningInstances(executable)
  if (stopped.length > 0) console.log(`Stopped the running ${displayPath(executable)} (pid ${stopped.join(', ')}).`)
}

/** Why an app built for `arch` can't be launched on a PC of `host`, or undefined when it can. */
export function launchProblem(arch: BuildArch, host: BuildArch, buildOnly: boolean): string | undefined {
  if (buildOnly || runsOn(arch, host)) return undefined
  return `An ${arch} app runs only on ${arch === 'arm64' ? 'ARM64' : arch} Windows, and this PC is ${host}. Build it with \`nitro-ui-windows build --arch ${arch}\` (or \`run --build-only\`), or \`package --arch ${arch}\` it, and run it on an ${arch === 'arm64' ? 'ARM64' : arch} PC.`
}

export async function runWindows(options: RunOptions): Promise<void> {
  const { root } = options
  const host = await hostArch()
  const arch = options.arch ?? host
  const problem = launchProblem(arch, host, options.buildOnly)
  if (problem !== undefined) throw new Error(problem)
  const configuration = configurationName(options.release)
  const usesDevServer = options.release === false && options.noDevServer !== true && options.buildOnly === false
  const writtenURL = effectiveServerURL(options.serverURL, process.env)
  const serverURL = usesDevServer ? await checkDevServer(root, writtenURL) : writtenURL
  const appArgs = launchArguments({ release: options.release, noDevServer: options.noDevServer, serverURL: serverURL, appArgs: options.appArgs })
  let executable: string
  if (options.skipBuild) {
    executable = executablePath(root, await readWindowsConfig(root), configuration, arch)
    if ((await fileExists(executable)) === false) {
      throw new Error(`${displayPath(executable)} doesn't exist. Run without --skip-build to build it first.`)
    }
  } else {
    const built = await buildWindows({
      root: root,
      release: options.release,
      arch: arch,
      jobs: options.jobs,
      envFile: options.envFile,
      verbose: options.verbose,
      // A running instance maps its bundle and locks its exe, so the build couldn't replace them.
      beforeNativeBuild: options.buildOnly ? undefined : stopInstances,
    })
    executable = built.executablePath
  }
  if (options.buildOnly) return

  await stopInstances(executable)

  const logPath = appLogPath(root, configuration)
  await mkdir(dirname(logPath), { recursive: true })
  const log = openFreshLog(logPath)
  try {
    if (options.attach === false) {
      // Detached, without a console, so it outlives this command and its terminal.
      const child = spawn(executable, appArgs, {
        cwd: dirname(executable),
        detached: true,
        windowsHide: true,
        stdio: ['ignore', log, log],
      })
      const pid = await new Promise<number>((resolvePid, reject) => {
        child.once('error', reject)
        child.once('spawn', () => resolvePid(child.pid ?? 0))
      })
      child.unref()
      console.log(
        usesDevServer
          ? `Launched ${displayPath(executable)} (pid ${pid}) against ${redactServerURL(serverURL)}. Its output goes to ${displayPath(logPath)}, which \`nitro-ui-windows start\` prints.`
          : `Launched ${displayPath(executable)} (pid ${pid}). Its output goes to ${displayPath(logPath)}; \`run --attach\` streams it.`,
      )
      return
    }

    const child = Bun.spawn([executable, ...appArgs], {
      cwd: dirname(executable),
      // The app is a GUI-subsystem exe: this makes it join the CLI's console, through which Ctrl+C reaches it.
      env: { ...process.env, NITRO_WINDOWS_ATTACH_CONSOLE: '1' },
      stdin: 'ignore',
      stdout: log,
      stderr: log,
    })
    console.log(`Launched ${displayPath(executable)} (pid ${child.pid}), following ${displayPath(logPath)}.`)
    const stopForwarding = process.platform === 'win32' ? awaitConsoleStop(child.pid) : forwardSignals(child)
    try {
      await followFile(logPath, child.exited)
      const status = await child.exited
      console.log(`${displayPath(executable)} exited with status ${status}.`)
      process.exitCode = status
    } finally {
      stopForwarding()
    }
  } finally {
    closeSync(log)
  }
}
