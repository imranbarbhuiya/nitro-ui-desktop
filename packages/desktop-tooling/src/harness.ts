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
  servers: z.array(harnessServerSchema).default([]),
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
  launch(serverURL: string, port: number): Promise<void>
}

const hostModuleSchema = z.object({
  runHarness: z.custom<(options: HarnessHostOptions) => Promise<unknown>>((value) => typeof value === 'function'),
})

export async function isListening(port: number): Promise<boolean> {
  try {
    const socket = await Bun.connect({ hostname: '127.0.0.1', port: port, socket: { data() {} } })
    socket.end()
    return true
  } catch {
    return false
  }
}

/**
 * Starts the app's test servers and waits until each accepts connections. Returns a function that stops the ones
 * it started.
 *
 * A port that already has a listener is an error unless `reuse` is set: the tests would run against whatever is
 * there, which may be another checkout's server or a stale one. With `reuse`, that server is used and left running.
 */
export async function startHarnessServers(
  servers: readonly HarnessServer[],
  options: { cwd: string; reuse: boolean; startTimeout?: number },
): Promise<() => void> {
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

  const processes: Bun.Subprocess[] = []
  const stop = (): void => {
    for (const child of processes) child.kill()
  }
  try {
    for (const server of toStart) {
      const command = server.command.join(' ')
      const child = Bun.spawn(server.command, { cwd: cwd, stdin: 'ignore', stdout: 'ignore', stderr: 'inherit' })
      processes.push(child)
      const deadline = Date.now() + startTimeout
      while ((await isListening(server.port)) === false) {
        if (child.exitCode !== null || child.signalCode !== null) {
          throw new Error(`\`${command}\` exited with ${child.exitCode === null ? child.signalCode : `status ${child.exitCode}`} before listening on port ${server.port}.`)
        }
        if (Date.now() > deadline) throw new Error(`\`${command}\` did not listen on port ${server.port} within ${startTimeout / 1000} s.`)
        await Bun.sleep(100)
      }
    }
  } catch (error) {
    stop()
    // Wait for them to go, so the caller can remove their working directory (Windows keeps it locked until then).
    await Promise.race([Promise.all(processes.map((child) => child.exited)), Bun.sleep(2000)])
    throw error
  }
  return stop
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

/** A positive whole number of milliseconds from a command-line option. */
export function parseMilliseconds(value: string | undefined, option: string, fallback: number): number {
  if (value === undefined) return fallback
  const parsed = Number(value)
  if (Number.isInteger(parsed) === false || parsed < 1) {
    throw new Error(`Invalid ${option} value "${value}". Expected a positive number of milliseconds.`)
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

export interface HarnessRunOptions {
  /** The app directory, searched for `*.harness.ts(x)` files. */
  root: string
  /** The app's entry file. */
  entry: string
  /** The platform the app asks the harness for its bundle as. */
  platform: string
  reactCompiler: boolean
  plugins: unknown[]
  /** Regular expressions; only files whose path relative to `root` matches one run. Empty runs every file. */
  patterns: string[]
  /** Absolute folders to leave out of the search. */
  ignored: string[]
  testNamePattern: string | undefined
  testTimeout: number
  launchTimeout: number
  servers: readonly HarnessServer[]
  reuseServers: boolean
  /** Starts the app so it loads the harness from `serverURL`, replacing a running one. Also called after a crash or hang. */
  launch(serverURL: string): Promise<void>
  /** Stops the app `launch` started, without waiting. Also called when the process exits early. */
  stopApp(): void
}

/**
 * Runs the app's harness tests with the installed `nitro-ui-harness`, which bundles the test files, serves them to
 * the app and prints the results. The process must run under the CLI's bundler preload, so the bundle is built for
 * the desktop platform. Test servers and the app are stopped when it returns, throws, or the process exits.
 */
export async function runHarnessTests(options: HarnessRunOptions): Promise<HarnessSummary> {
  const imported: unknown = await import(harnessHostPath(options.root))
  const host = hostModuleSchema.parse(imported)
  const stopServers = await startHarnessServers(options.servers, { cwd: options.root, reuse: options.reuseServers })
  const cleanUp = (): void => {
    stopServers()
    options.stopApp()
  }
  process.on('exit', cleanUp)
  try {
    const summary = await host.runHarness({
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
      launch: (serverURL) => options.launch(serverURL),
    })
    return summarySchema.parse(summary)
  } finally {
    process.off('exit', cleanUp)
    cleanUp()
  }
}
