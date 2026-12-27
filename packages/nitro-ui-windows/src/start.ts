import { open, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { devServerMarkerPath, writeDevServerMarker } from '#tooling/devServerMarker'
import { writeEnvTypes } from '#tooling/envTypes'
import { displayPath, fileExists, isMissingFile } from '#tooling/files'
import { packageDirectory } from '#tooling/packageDirectory'
import { runCapture, stopOnSignals } from '#tooling/run'
import { readOptionalAppConfig, readWindowsConfig, WINDOWS_CONFIG_PATH } from './config'
import { SERVE_HOST_VARIABLE } from './loopbackServer'
import { resolutionRoots } from './packageDirectory'
import { appLogPath, awaitConsoleStop, parseServerURL, redactServerURL } from './runApp'
import { DEFAULT_DEV_SERVER_PORT, DEV_SERVER_HOST, devServerURL, START_ENV_FILE_VARIABLE, START_PORT_VARIABLE, START_ROOT_VARIABLE } from './startKeys'
import { verifyInstalledVersions } from './versions'

interface StartOptions {
  root: string
  port?: number
  /** Replaces the app's `.env` files. */
  envFile?: string
}

/**
 * `--port`, else the port of `NITRO_DEV_SERVER_URL` as `run` and the app read it (parseServerURL: `127.0.0.1:7000`
 * is port 7000), else 8081. A variable `run` refuses is named in a warning (`warn`, for the tests): start serves on
 * 8081 anyway, and `run` fails on it until it is fixed or unset.
 */
export function requestedPort(explicitPort: number | undefined, envURL: string | undefined, warn: (message: string) => void = (message) => console.warn(message)): number {
  if (explicitPort !== undefined) return explicitPort
  if (envURL !== undefined && envURL !== '') {
    let parsed: URL
    try {
      parsed = parseServerURL(envURL)
    } catch (error) {
      // An address run refuses too: start's own default, said out loud (without a password the value may hold: the
      // reason, parseServerURL's message, leaves it out too).
      const reason = error instanceof Error ? error.message : String(error)
      warn(
        `NITRO_DEV_SERVER_URL is "${redactServerURL(envURL)}", which \`run\` refuses (${reason}). ` +
          `\`start\` serves on port ${DEFAULT_DEV_SERVER_PORT}; fix or unset the variable, or pass --port and --server.`,
      )
      return DEFAULT_DEV_SERVER_PORT
    }
    const numeric = Number(parsed.port)
    if (parsed.port !== '' && Number.isInteger(numeric) && numeric >= 1 && numeric <= 65535) return numeric
  }
  return DEFAULT_DEV_SERVER_PORT
}

type Listen = (hostname: string, port: number) => { stop(closeActiveConnections?: boolean): void }

const listenOn: Listen = (hostname, port) => Bun.listen({ hostname: hostname, port: port, socket: { data() {} } })

/**
 * Fails when something on this PC already listens on `port` on a loopback address: 127.0.0.1, which `start` uses, or
 * ::1, where `localhost` goes first, so `--server http://localhost:<port>` would reach the other server. `listen` is
 * for the tests.
 */
export async function assertPortAvailable(port: number, listen: Listen = listenOn): Promise<void> {
  const inUse = () => new Error(`Port ${port} is already in use. Stop the process using it or pass \`--port <port>\`.`)
  for (const hostname of [DEV_SERVER_HOST, '::1']) {
    let listener: ReturnType<Listen> | undefined
    try {
      listener = listen(hostname, port)
    } catch (error) {
      const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : ''
      const message = error instanceof Error ? error.message : String(error)
      if (code === 'EADDRINUSE' || message.includes('EADDRINUSE') || message.toLowerCase().includes('in use')) throw inUse()
      // Bun may say no more than "Failed to listen", whatever the cause. On ::1 the other cause is a PC without IPv6:
      // told apart by whether ::1 takes any port at all.
      if (hostname === '::1') {
        let any: ReturnType<Listen> | undefined
        try {
          any = listen(hostname, 0)
        } catch {
          continue
        } finally {
          any?.stop(true)
        }
        throw inUse()
      }
      if (message.includes('Failed to listen')) throw inUse()
      throw error
    } finally {
      listener?.stop(true)
    }
  }
}

type StatFile = (path: string) => Promise<{ size: bigint; ino: bigint }>

/**
 * Prints what the Debug app writes to its log (`run` sends its stdout and stderr there, JS `console` output included)
 * until the returned function is called. `run` starts a new log file at each launch, so a file with another ID, or one
 * that got shorter, is read again from the start. A file ID counts only where the filesystem has stable ones: not 0,
 * and the same at a second look (else every poll would see a new file); there, only a shorter file starts over.
 * `statFile` is for the tests.
 */
export function followAppLog(
  path: string,
  write: (text: string) => void = (text) => process.stdout.write(text),
  statFile: StatFile = (file) => stat(file, { bigint: true }),
): () => void {
  let position: number | undefined
  let fileID: bigint | undefined
  let stableIDs = true
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const decoder = new TextDecoder()
  const buffer = Buffer.alloc(64 * 1024)
  const poll = async (): Promise<void> => {
    try {
      const info = await statFile(path)
      const size = Number(info.size)
      let newID = stableIDs && fileID !== undefined && fileID !== 0n && info.ino !== 0n && info.ino !== fileID
      if (newID && (await statFile(path)).ino !== info.ino) {
        // IDs that change between two looks at one file say nothing: from now on only a shorter file starts over.
        stableIDs = false
        newID = false
      }
      // What the log held before `start` ran is an earlier session's output.
      if (position === undefined) position = size
      else if (newID || size < position) position = 0
      fileID = info.ino
      if (size > position) {
        const file = await open(path, 'r')
        try {
          for (;;) {
            const { bytesRead } = await file.read(buffer, 0, buffer.length, position)
            if (bytesRead === 0) break
            position += bytesRead
            if (stopped === false) write(decoder.decode(buffer.subarray(0, bytesRead), { stream: true }))
          }
        } finally {
          await file.close()
        }
      }
    } catch (error) {
      if (isMissingFile(error) === false && stopped === false) console.warn(`Can't follow ${path}: ${error instanceof Error ? error.message : String(error)}`)
      if (isMissingFile(error)) {
        position = 0
        fileID = undefined
      }
    }
    if (stopped === false) timer = setTimeout(() => void poll(), 250)
  }
  void poll()
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}

export async function startWindowsDevServer(options: StartOptions): Promise<void> {
  const { root, port, envFile } = options
  const hasProject = await fileExists(join(root, WINDOWS_CONFIG_PATH))
  // windows/config.json can override the entry; everything else comes from app.json.
  const windowsConfig = hasProject ? await readWindowsConfig(root) : undefined
  const appConfig = await readOptionalAppConfig(root)
  const entry = windowsConfig?.entry ?? appConfig.entry

  const effectivePort = requestedPort(port, process.env.NITRO_DEV_SERVER_URL)
  await assertPortAvailable(effectivePort)

  const roots = resolutionRoots(root)
  await verifyInstalledVersions({ root: root, searchRoots: roots, layoutEngine: appConfig.layoutEngine })
  await writeEnvTypes(root, roots)

  const bundlerDirectory = packageDirectory('nitro-ui-bundler', roots)
  const env: Record<string, string | undefined> = {
    ...process.env,
    NITRO_UI_WINDOWS_BUNDLER_DIRECTORY: bundlerDirectory,
    // The dev server takes its port from this URL, and prints it.
    NITRO_DEV_SERVER_URL: devServerURL(effectivePort),
    [SERVE_HOST_VARIABLE]: DEV_SERVER_HOST,
  }
  // The preload takes the iOS and Android keys out of the dev server's, and adds `d` and `shift+d` when there is a
  // Windows project to build.
  env[START_PORT_VARIABLE] = String(effectivePort)
  if (hasProject) env[START_ROOT_VARIABLE] = root
  env[START_ENV_FILE_VARIABLE] = envFile

  const server = Bun.spawn(
    [
      process.execPath,
      '--preload',
      resolve(import.meta.dir, 'preload.ts'),
      join(bundlerDirectory, 'src', 'dev.ts'),
      resolve(root, entry),
      '--ios-project',
      resolve(root, appConfig.ios.project),
      '--ios-scheme',
      appConfig.ios.scheme,
      '--react-compiler',
      String(appConfig.reactCompiler),
      '--root',
      resolve(root),
      '--plugins',
      JSON.stringify(appConfig.bundler.plugins),
      ...(envFile === undefined ? [] : ['--env-file', envFile]),
    ],
    { cwd: root, env: env, stdin: 'inherit', stdout: 'inherit', stderr: 'inherit' },
  )
  console.log(`This dev server builds Windows bundles and listens on ${DEV_SERVER_HOST} only. Run iOS and Android apps against \`nitro-ui start\`.`)

  // Ctrl+C reaches the dev server through the console it shares with this command (see awaitConsoleStop).
  const stopForwarding = process.platform === 'win32' ? awaitConsoleStop(server.pid) : stopOnSignals(server)
  let removeMarker = () => {}
  let stopAppLog = () => {}
  try {
    try {
      removeMarker = await writeDevServerMarker(root, 'windows', effectivePort)
    } catch (error) {
      // Without the marker `run` would take this server for someone else's: stop it rather than leave it serving.
      if (process.platform === 'win32') await runCapture(['taskkill', '/PID', String(server.pid), '/T', '/F'], { cwd: tmpdir() })
      else server.kill()
      await server.exited
      throw new Error(`Can't record the dev server in ${displayPath(devServerMarkerPath(root, 'windows'))}: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (hasProject) stopAppLog = followAppLog(appLogPath(root, 'Debug'))
    const exitCode = await server.exited
    if (exitCode !== 0) process.exitCode = exitCode
  } finally {
    stopAppLog()
    stopForwarding()
    removeMarker()
  }
}
