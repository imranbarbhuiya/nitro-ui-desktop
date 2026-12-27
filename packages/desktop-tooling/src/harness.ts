import { spawn, type ChildProcess } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { z } from 'zod'
import { SUPPORTED_NITRO_UI_VERSION } from './versions'

/** A host process the tests reach at `http://127.0.0.1:<port>`, such as a local HTTP server. */
const harnessServerSchema = z.object({
  command: z.array(z.string().min(1)).min(1),
  port: z.number().int().min(1).max(65535),
})

/** `harness` in app.json, as upstream `nitro-ui test` reads it. */
export const harnessConfigSchema = z.object({
  servers: z
    .array(harnessServerSchema)
    .superRefine((servers, context) => {
      servers.forEach((server, index) => {
        const first = servers.findIndex((other) => other.port === server.port)
        // The second one could never bind, and would pass as started because the first one answers on the port.
        if (first !== index) context.addIssue({ code: 'custom', path: [index, 'port'], message: `port ${server.port} is already used by servers.${first}` })
      })
    })
    .default([]),
}).prefault({})

export type HarnessServer = z.infer<typeof harnessServerSchema>

const summarySchema = z.object({
  files: z.object({ passed: z.number(), failed: z.number() }),
  tests: z.object({ passed: z.number(), failed: z.number(), skipped: z.number(), todo: z.number() }),
})

export type HarnessSummary = z.infer<typeof summarySchema>

/** What `runHarness` from `nitro-ui-harness/host` takes. */
interface HarnessHostOptions {
  root: string
  entry: string
  platform: string
  patterns: string[]
  ignored: string[]
  testNamePattern: string | undefined
  testTimeout: number
  launchTimeout: number
  reactCompiler: boolean
  plugins: unknown[]
  envFile: string | undefined
  launch(serverURL: string, port: number): Promise<void>
}

const hostModuleSchema = z.object({
  runHarness: z.custom<(options: HarnessHostOptions) => Promise<unknown>>((value) => typeof value === 'function'),
})

export async function isListening(port: number): Promise<boolean> {
  const connecting = Bun.connect({ hostname: '127.0.0.1', port: port, socket: { data() {} } }).then(
    (socket) => {
      socket.end()
      return true
    },
    () => false,
  )
  // A connect that neither succeeds nor is refused means something holds the port.
  return Promise.race([connecting, Bun.sleep(1000).then(() => true)])
}

/** The test servers a run started. */
export interface HarnessServers {
  /** Stops the servers and what they started, and waits until they are gone. */
  stop(): Promise<void>
  /** Set when a server exited while the tests needed it, so the run's results can't be trusted. */
  failure(): string | undefined
  /** The servers' process groups, for another process to end if this one is killed. Empty where there are none. */
  groups(): number[]
}

/** A server gets this long to exit after SIGTERM before it is killed. */
const STOP_GRACE = 2000
/** A server that can't bind its port exits within about this long of something else answering on it. */
const BIND_SETTLE = 250

/**
 * Starts the app's test servers and waits until each accepts connections.
 *
 * A port that already has a listener is an error unless `reuse` is set: the tests would run against whatever is
 * there, which may be another checkout's server or a stale one. With `reuse`, that server is used and left running.
 *
 * Each server leads its own process group where the platform has them, so the processes it starts (as with
 * `npm run server`) stop with it. The command has to stay in the foreground: a server that exits while the port
 * still answers isn't the one answering. The servers are killed if this process exits without calling `stop`.
 */
export async function startHarnessServers(
  servers: readonly HarnessServer[],
  options: { cwd: string; reuse: boolean; startTimeout?: number },
): Promise<HarnessServers> {
  const { cwd, reuse } = options
  const startTimeout = options.startTimeout ?? 30_000
  const toStart: HarnessServer[] = []
  for (const server of servers) {
    if ((await isListening(server.port)) === false) {
      toStart.push(server)
    } else if (reuse) {
      console.log(`Using the server already listening on port ${server.port}.`)
    } else {
      throw new Error(
        `Port ${server.port} is already in use, so \`${server.command.join(' ')}\` can't start. ` +
        `Stop the process using it, or pass --reuse-servers to run the tests against it.`,
      )
    }
  }

  const ownGroup = process.platform !== 'win32'
  interface Started {
    child: ChildProcess
    port: number
    ended(): string | undefined
    /** Nothing is left of the server's process group. Its id can go to another process, so it is never signalled again. */
    released: boolean
  }
  const started: Started[] = []
  let stopping = false
  let failure: string | undefined

  const signal = (server: Started, name: NodeJS.Signals | 0): boolean => {
    const { child } = server
    if (child.pid === undefined || server.released) return false
    try {
      if (ownGroup) process.kill(-child.pid, name)
      else if (name === 0) return child.exitCode === null && child.signalCode === null
      else child.kill(name)
      return true
    } catch {
      // Nothing is left in the group. A group outlives its leader while it has members, so only then is it over.
      if (server.ended() !== undefined) server.released = true
      return false
    }
  }
  // A process that is exiting leaves its group a moment before its port closes, so each of the three is checked.
  const gone = async (): Promise<boolean> => {
    for (const server of started) {
      if (signal(server, 0) || server.ended() === undefined || (await isListening(server.port))) return false
    }
    return true
  }
  // `exit` listeners can't wait, and a server may ignore SIGTERM.
  const killAll = (): void => {
    for (const server of started) signal(server, 'SIGKILL')
  }
  const waitUntilGone = async (timeout: number): Promise<void> => {
    const deadline = Date.now() + timeout
    while ((await gone()) === false && Date.now() < deadline) await Bun.sleep(25)
  }
  const stop = async (): Promise<void> => {
    stopping = true
    for (const server of started) signal(server, 'SIGTERM')
    await waitUntilGone(STOP_GRACE)
    killAll()
    // Once they are gone, their ports and working directory are free.
    await waitUntilGone(STOP_GRACE)
    process.off('exit', killAll)
  }

  // Before the first server starts: a signal can end this process while a later one is still starting.
  process.on('exit', killAll)
  try {
    for (const server of toStart) {
      const command = server.command.join(' ')
      const [executable, ...args] = server.command
      if (executable === undefined) throw new Error('Internal error: empty server command.')
      const child = spawn(executable, args, { cwd: cwd, detached: ownGroup, stdio: ['ignore', 'ignore', 'inherit'] })
      // A server that won't stop must not keep this process alive.
      child.unref()
      let ended: string | undefined
      let listening = false
      const entry: Started = { child: child, port: server.port, ended: () => ended, released: false }
      started.push(entry)
      const exited = new Promise<void>((resolve) => {
        const finish = (how: string): void => {
          ended ??= how
          // The server ended on its own: what it started goes now, while the group's id is still its own.
          if (stopping === false) {
            signal(entry, 'SIGKILL')
            entry.released = true
          }
          if (listening && stopping === false) {
            failure ??= `\`${command}\` ${how} while the tests were running, so they ran without the server on port ${server.port}.`
            console.error(failure)
          }
          resolve()
        }
        child.once('exit', (code, signalName) => finish(`exited with ${signalName ?? `status ${code}`}`))
        child.once('error', (error) => finish(`could not be started (${error.message})`))
      })

      const deadline = Date.now() + startTimeout
      while ((await isListening(server.port)) === false) {
        if (ended !== undefined) throw new Error(`\`${command}\` ${ended} before listening on port ${server.port}.`)
        if (Date.now() > deadline) throw new Error(`\`${command}\` did not listen on port ${server.port} within ${startTimeout / 1000} s.`)
        await Bun.sleep(100)
      }
      // Something answers on the port. It is this server only if the server is still running.
      await Promise.race([exited, Bun.sleep(BIND_SETTLE)])
      if (ended !== undefined) {
        throw new Error(
          `\`${command}\` ${ended} (or went to the background), and something else answers on port ${server.port}. ` +
          `Stop that process, or pass --reuse-servers to run the tests against it.`,
        )
      }
      listening = true
    }
  } catch (error) {
    await stop()
    throw error
  }
  return {
    stop: stop,
    failure: () => failure,
    groups: () => (ownGroup ? started.flatMap(({ child, released }) => (child.pid === undefined || released ? [] : [child.pid])) : []),
  }
}

/** The installed `nitro-ui-harness/host` module of the app at `root`. */
export function harnessHostPath(root: string): string {
  try {
    return createRequire(join(root, 'package.json')).resolve('nitro-ui-harness/host')
  } catch {
    throw new Error(
      `nitro-ui-harness is not installed in ${root}. Add it with \`bun add -d nitro-ui-harness@${SUPPORTED_NITRO_UI_VERSION}\`.`,
    )
  }
}

/** The longest delay a timer takes. */
const MAX_MILLISECONDS = 2_147_483_647

/** A whole number of milliseconds from a command-line option, written in digits only. */
export function parseMilliseconds(value: string | undefined, option: string, fallback: number): number {
  if (value === undefined) return fallback
  const parsed = /^\d+$/.test(value) ? Number(value) : Number.NaN
  if (Number.isSafeInteger(parsed) === false || parsed < 1 || parsed > MAX_MILLISECONDS) {
    throw new Error(`Invalid ${option} value "${value}". Expected a whole number of milliseconds from 1 to ${MAX_MILLISECONDS}.`)
  }
  return parsed
}

/** Throws when `pattern` isn't a regular expression, naming what it was passed as. */
export function assertRegularExpression(pattern: string, what: string): void {
  try {
    new RegExp(pattern)
  } catch (error) {
    throw new Error(`${what} "${pattern}" is not a regular expression: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** An app `launch` started. */
export interface LaunchedApp {
  /** Settles when the app exits on its own. Stays pending when `stopApp` stops it. */
  exited: Promise<void>
}

export interface HarnessRunOptions {
  /** The app directory, searched for `*.harness.ts(x)` files. */
  root: string
  /** The app's entry file. */
  entry: string
  /** The platform the app asks the harness for its bundle as. */
  platform: string
  reactCompiler: boolean
  plugins: unknown[]
  /** Replaces the app's `.env` files. */
  envFile: string | undefined
  /** Regular expressions; only files whose path relative to `root` matches one run. Empty runs every file. */
  patterns: string[]
  /** Absolute folders to leave out of the search. */
  ignored: string[]
  testNamePattern: string | undefined
  testTimeout: number
  launchTimeout: number
  /** Starts the app so it loads the harness from `serverURL`, replacing a running one. Also called after a crash or hang. */
  launch(serverURL: string): Promise<LaunchedApp>
  /** Stops the app `launch` started, without waiting. Also called when the process exits early. */
  stopApp(): void
  /** How long after the app exits on its own the harness has to react, before the run is given up. */
  exitGrace?: number
}

/**
 * Runs the app's harness tests with the installed `nitro-ui-harness`, which bundles the test files, serves them to
 * the app and prints the results. The process must run under the CLI's bundler preload, so the bundle is built for
 * the desktop platform. The app is stopped when it returns, throws, or the process exits.
 */
export async function runHarnessTests(options: HarnessRunOptions): Promise<HarnessSummary> {
  const imported: unknown = await import(harnessHostPath(options.root))
  const host = hostModuleSchema.parse(imported)
  const exitGrace = options.exitGrace ?? 3000
  let launches = 0
  let done = false
  const neverConnected = Promise.withResolvers<never>()
  neverConnected.promise.catch(() => {})
  process.on('exit', options.stopApp)
  try {
    const run = host.runHarness({
      root: options.root,
      entry: options.entry,
      platform: options.platform,
      patterns: options.patterns,
      ignored: options.ignored,
      testNamePattern: options.testNamePattern,
      testTimeout: options.testTimeout,
      launchTimeout: options.launchTimeout,
      reactCompiler: options.reactCompiler,
      plugins: options.plugins,
      envFile: options.envFile,
      launch: async (serverURL) => {
        launches += 1
        const launch = launches
        const app = await options.launch(serverURL)
        const watch = async (): Promise<void> => {
          await app.exited
          // When a connected app dies, the harness reports it at once and relaunches or finishes. When it does
          // neither, the app never connected, and the harness would wait out the whole launch timeout.
          await Bun.sleep(exitGrace)
          if (done === false && launches === launch) neverConnected.reject(new Error('The app exited before it connected to the harness.'))
        }
        watch().catch(() => {})
      },
    })
    return summarySchema.parse(await Promise.race([run, neverConnected.promise]))
  } finally {
    done = true
    process.off('exit', options.stopApp)
    options.stopApp()
  }
}
