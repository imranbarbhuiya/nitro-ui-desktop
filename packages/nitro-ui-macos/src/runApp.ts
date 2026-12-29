import { spawn } from 'node:child_process'
import { closeSync, openSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { constants } from 'node:os'
import { dirname, join } from 'node:path'
import { directoryExists, displayPath, fileExists } from '#tooling/files'
import { FORWARDED_SIGNALS, forwardSignals, runCapture } from '#tooling/run'
import { appExecutablePath, appOutputPath, resetAppOutput, streamAppLogs } from './appLogs'
import { buildMacOS, type BuildArch } from './build'
import { isMacOSDevServer } from './devServerMarker'
import { readMacOSConfig, type ResolvedMacOSConfig } from './config'
import { WIDGET_PRODUCT } from './widgets'

interface RunAppOptions {
  root: string
  release: boolean
  arch?: BuildArch
  jobs?: number
  scratchPath?: string
  skipBuild?: boolean
  buildOnly?: boolean
  attach?: boolean
  serverURL?: string
  noDevServer?: boolean
  appArgs?: string[]
  /** Replaces the app's `.env` files. */
  envFile?: string
  verbose?: boolean
}

/** An http or https dev server URL, as `run` takes it. */
export function parseServerURL(serverURL: string): URL {
  let url: URL | undefined
  try {
    url = new URL(serverURL)
  } catch {
    url = undefined
  }
  if (url === undefined || (url.protocol !== 'http:' && url.protocol !== 'https:')) {
    throw new Error(`Invalid dev server URL "${serverURL}". Pass an http URL such as --server http://localhost:8081.`)
  }
  return url
}

export async function assertDevServerReachable(serverURL: string): Promise<void> {
  const probeURL = new URL('/client.js', parseServerURL(serverURL))
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 1500)
  try {
    const response = await fetch(probeURL, { method: 'HEAD', signal: controller.signal })
    if (response.ok || response.status === 405) return
    throw new Error(`HTTP ${response.status}`)
  } catch {
    throw new Error(
      `Dev server is not running at ${serverURL}. Start the dev server with \`nitro-ui-macos start\` (\`bun run macos:start\`), ` +
      `pass \`--server <url>\` if it runs elsewhere, or pass \`--no-dev-server\` to use the bundled JS.`,
    )
  } finally {
    clearTimeout(timer)
  }
}

export function buildLaunchArgs(options: {
  executablePath: string
  release: boolean
  noDevServer?: boolean
  serverURL: string
  appArgs?: string[]
}): string[] {
  const args: string[] = [options.executablePath]
  if (options.release === false) {
    if (options.noDevServer === true) {
      args.push('-NitroUINoDevServer', 'YES')
    } else {
      args.push('-NitroUIDevServerURL', options.serverURL)
    }
  }
  if (options.appArgs !== undefined && options.appArgs.length > 0) {
    args.push(...options.appArgs)
  }
  return args
}

/** Flushes Foundation's stdout on every write, so output reaches the log file as it happens. */
export function launchEnvironment(env: Record<string, string | undefined>): Record<string, string | undefined> {
  return { ...env, NSUnbufferedIO: 'YES' }
}

/** PIDs in `ps -axww -o pid=,args=` output whose process runs one of the executables. */
export function findAppProcesses(psOutput: string, executablePaths: readonly string[]): number[] {
  const pids: number[] = []
  for (const line of psOutput.split('\n')) {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line)
    if (match === null || match[1] === undefined || match[2] === undefined) continue
    const command = match[2]
    if (executablePaths.some((path) => command === path || command.startsWith(`${path} `))) {
      pids.push(Number(match[1]))
    }
  }
  return pids
}

function errorCode(error: unknown): unknown {
  return error instanceof Error && 'code' in error ? error.code : undefined
}

/** Sends `signal`, and returns whether the process could receive it: it may have exited, or belong to another user. */
export function sendSignal(pid: number, signal: NodeJS.Signals | 0): boolean {
  try {
    process.kill(pid, signal)
    return true
  } catch (error) {
    const code = errorCode(error)
    if (code === 'ESRCH' || code === 'EPERM') return false
    throw error
  }
}

/** The widget extension inside the app that holds `executablePath`. */
function widgetExtensionPath(executablePath: string): string {
  return join(dirname(executablePath), '../PlugIns', `${WIDGET_PRODUCT}.appex`)
}

/**
 * Quits any Debug or Release instance of the app, so the new launch replaces it like `simctl launch --terminate-running-process`.
 * Its widget extension quits too: macOS keeps that process across builds, and it would go on drawing the old widgets.
 */
export async function stopRunningApp(root: string, config: Pick<ResolvedMacOSConfig, 'name' | 'product'>): Promise<void> {
  const ps = await runCapture(['ps', '-axww', '-o', 'pid=,args='], { cwd: root })
  if (ps.exitCode !== 0) return
  const apps = [appExecutablePath(root, config, false), appExecutablePath(root, config, true)]
  const executables = apps.flatMap((app) => [app, join(widgetExtensionPath(app), 'Contents/MacOS', WIDGET_PRODUCT)])
  const found = findAppProcesses(ps.stdout, executables).filter((pid) => pid !== process.pid)
  // An instance another user runs can't be quit from here; it doesn't stop this launch.
  const pids = found.filter((pid) => sendSignal(pid, 'SIGTERM'))
  const isRunning = (pid: number): boolean => sendSignal(pid, 0)
  const deadline = Date.now() + 5000
  while (pids.some(isRunning) && Date.now() < deadline) await Bun.sleep(100)
  for (const pid of pids.filter(isRunning)) sendSignal(pid, 'SIGKILL')
}

/**
 * Launches the app in its own session with stdout and stderr in `outputPath`, and returns whether it is still
 * running a second later. If it quit by then, its output is printed, and a non-zero exit throws.
 */
async function launchDetached(args: string[], root: string, outputPath: string): Promise<boolean> {
  const [executable, ...rest] = args
  if (executable === undefined) throw new Error('Internal error: missing executable path.')
  await resetAppOutput(outputPath)
  const output = openSync(outputPath, 'a')
  try {
    const child = spawn(executable, rest, {
      cwd: root,
      env: launchEnvironment(process.env),
      detached: true,
      stdio: ['ignore', output, output],
    })
    const exited = new Promise<number | null>((resolve) => child.once('exit', (code) => resolve(code)))
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve)
      child.once('error', reject)
    })
    // A crash at launch would otherwise go unnoticed once the CLI returns.
    const early = await Promise.race([exited, Bun.sleep(1000).then(() => 'running' as const)])
    child.unref()
    if (early === 'running') return true
    const printed = (await readFile(outputPath, 'utf8')).trimEnd()
    if (printed !== '') console.log(printed)
    if (early !== 0) {
      throw new Error(`The app exited right after launch with ${early === null ? 'a signal' : `status ${early}`}. Its output is above and in ${displayPath(outputPath)}.`)
    }
    return false
  } finally {
    closeSync(output)
  }
}

/**
 * Launches the app with its stdout, stderr, and unified log (including JS `console`) streamed here until it quits.
 * Ctrl+C, SIGTERM, and SIGHUP go to the app; the CLI waits for it to quit and returns its exit status.
 */
async function launchAttached(args: string[], root: string, executablePath: string): Promise<number> {
  let stopLogs: () => void = () => {}
  try {
    stopLogs = await streamAppLogs(executablePath, { javaScript: true })
  } catch (error) {
    console.warn(`JS logs won't stream here: ${error instanceof Error ? error.message : String(error)}`)
  }
  let stopForwarding: () => void = () => {}
  try {
    const child = Bun.spawn(args, {
      cwd: root,
      env: launchEnvironment(process.env),
      stdin: 'inherit',
      stdout: 'inherit',
      stderr: 'inherit',
    })
    stopForwarding = forwardSignals(child)
    return await child.exited
  } finally {
    stopForwarding()
    // `log stream` delivers entries shortly after they are written. A signal while waiting still stops it: Bun
    // doesn't run exit listeners when a signal kills the process.
    const exitNow = (signal: NodeJS.Signals): void => {
      stopLogs()
      process.exit(128 + (constants.signals[signal] ?? 0))
    }
    for (const signal of FORWARDED_SIGNALS) process.once(signal, exitNow)
    await Bun.sleep(500)
    for (const signal of FORWARDED_SIGNALS) process.off(signal, exitNow)
    stopLogs()
  }
}

/** The last build of the app, for commands that launch without building. Throws when there is none. */
export async function lastBuild(root: string, release: boolean): Promise<{ config: ResolvedMacOSConfig; executablePath: string }> {
  const config = await readMacOSConfig(root)
  const executablePath = appExecutablePath(root, config, release)
  if ((await fileExists(executablePath)) === false) {
    throw new Error(`No build at ${executablePath}. Build the app first with \`nitro-ui-macos build${release ? ' --release' : ''}\`.`)
  }
  return { config: config, executablePath: executablePath }
}

const LSREGISTER = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister'

/**
 * Tells macOS about the build's widget extension, so the widget gallery lists it. macOS finds extensions by itself only
 * in apps that Finder or LaunchServices opened.
 */
async function registerWidgets(root: string, executablePath: string): Promise<void> {
  const extension = widgetExtensionPath(executablePath)
  if ((await directoryExists(extension)) === false) return
  // The extension only registers once LaunchServices knows its app.
  for (const command of [[LSREGISTER, '-f', dirname(dirname(dirname(executablePath)))], ['pluginkit', '-a', extension]]) {
    const result = await runCapture(command, { cwd: root })
    if (result.exitCode !== 0) console.warn(`Could not register the app's widgets: ${result.stderr.trim() || result.stdout.trim()}`)
  }
}

export async function runMacOS(options: RunAppOptions): Promise<void> {
  const { root, release, arch, jobs, scratchPath, skipBuild, buildOnly, serverURL, noDevServer, verbose } = options
  const buildOptions = { root: root, release: release, arch: arch, jobs: jobs, scratchPath: scratchPath, envFile: options.envFile, verbose: verbose }
  if (buildOnly === true) {
    await buildMacOS(buildOptions)
    return
  }

  const effectiveServerURL = serverURL ?? (process.env.NITRO_DEV_SERVER_URL || 'http://localhost:8081')
  const usesDevServer = release === false && noDevServer !== true
  if (usesDevServer) {
    await assertDevServerReachable(effectiveServerURL)
    if ((await isMacOSDevServer(root, effectiveServerURL)) === false) {
      console.warn(
        `The dev server at ${effectiveServerURL} wasn't started by \`nitro-ui-macos start\` for this app. ` +
        `If it is \`nitro-ui start\`, it serves the iOS bundle: \`Platform.OS\` is 'ios' and desktop APIs throw. ` +
        `Run \`bun run macos:start\` on its own port instead (see --port and --server).`,
      )
    }
  }

  const { config, executablePath } = skipBuild === true ? await lastBuild(root, release) : await buildMacOS(buildOptions)

  const args = buildLaunchArgs({
    executablePath: executablePath,
    release: release,
    noDevServer: noDevServer,
    serverURL: effectiveServerURL,
    appArgs: options.appArgs,
  })

  await stopRunningApp(root, config)
  await registerWidgets(root, executablePath)
  if (options.attach === true) {
    const exitCode = await launchAttached(args, root, executablePath)
    if (exitCode !== 0) process.exitCode = exitCode
    return
  }

  const outputPath = appOutputPath(root, release)
  if ((await launchDetached(args, root, outputPath)) === false) {
    console.log('macOS app exited.')
    return
  }
  const output = displayPath(outputPath)
  console.log(
    usesDevServer
      ? `macOS app running. JS logs stream to the \`nitro-ui-macos start\` terminal; stdout and stderr go to ${output}.`
      : `macOS app running. stdout and stderr go to ${output}; pass --attach to stream them and JS logs here.`,
  )
}
