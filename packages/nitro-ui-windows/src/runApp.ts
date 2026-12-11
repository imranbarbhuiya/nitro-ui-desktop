import { spawn } from 'node:child_process'
import { closeSync, openSync } from 'node:fs'
import { mkdir, open } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { displayPath, fileExists } from '#tooling/files'
import { FORWARDED_SIGNALS, forwardSignals, runCapture } from '#tooling/run'
import { buildWindows, configurationName, executablePath, type BuildArch, type BuildConfiguration } from './build'
import { readWindowsConfig } from './config'
import { sameWindowsPath } from './paths'
import { STAGE_DIRECTORY } from './prepare'

export interface RunOptions {
  root: string
  release: boolean
  arch?: BuildArch
  jobs?: number
  attach: boolean
  buildOnly: boolean
  skipBuild: boolean
  appArgs: string[]
  verbose?: boolean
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
function awaitConsoleStop(pid: number): () => void {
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

export async function runWindows(options: RunOptions): Promise<void> {
  const { root } = options
  const configuration = configurationName(options.release)
  let executable: string
  if (options.skipBuild) {
    executable = executablePath(root, await readWindowsConfig(root), configuration)
    if ((await fileExists(executable)) === false) {
      throw new Error(`${displayPath(executable)} doesn't exist. Run without --skip-build to build it first.`)
    }
  } else {
    const built = await buildWindows({
      root: root,
      release: options.release,
      arch: options.arch,
      jobs: options.jobs,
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
  const log = openSync(logPath, 'w')
  try {
    if (options.attach === false) {
      // Detached, without a console, so it outlives this command and its terminal.
      const child = spawn(executable, options.appArgs, {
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
      console.log(`Launched ${displayPath(executable)} (pid ${pid}). Its output goes to ${displayPath(logPath)}; \`run --attach\` streams it.`)
      return
    }

    const child = Bun.spawn([executable, ...options.appArgs], {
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
