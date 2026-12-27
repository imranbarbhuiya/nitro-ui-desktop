import { mkdir, open, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import { z } from 'zod'
import { isMissingFile } from '#tooling/files'
import type { ResolvedMacOSConfig } from './config'

const logEntrySchema = z.object({
  eventMessage: z.string(),
  messageType: z.string(),
  category: z.string(),
})

/** The executable inside `macos/build/<config>/<Name>.app`. */
export function appExecutablePath(root: string, config: Pick<ResolvedMacOSConfig, 'name' | 'product'>, release: boolean): string {
  return join(root, 'macos/build', release ? 'release' : 'debug', `${config.name}.app`, 'Contents/MacOS', config.product)
}

/** Where `run` sends the app's stdout and stderr when it doesn't stay attached. */
export function appOutputPath(root: string, release: boolean): string {
  return join(root, '.nitro/macos/logs', release ? 'release.log' : 'debug.log')
}

/** Replaces the app's output file with an empty one, so a reader following it starts over at the new launch. */
export async function resetAppOutput(path: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await rm(path, { force: true })
  await writeFile(path, '')
}

/**
 * Selects the unified log messages the app binary writes itself, including JavaScript `console` output
 * (NitroUI's Logger writes it under the "JavaScript" category) and the app's own native logging. Nitro Modules'
 * internal info messages (redacted as `<private>`) are left out, and so are system frameworks' messages: AppKit
 * logs many non-actionable errors per launch. Console.app still shows everything. `javaScript: false` leaves out the
 * console output too.
 */
export function appLogPredicate(executablePath: string, options: { javaScript: boolean }): string {
  const executable = JSON.stringify(executablePath)
  const directory = JSON.stringify(`${dirname(executablePath)}/`)
  return `processImagePath == ${executable} AND senderImagePath BEGINSWITH ${directory} AND NOT (subsystem == "com.margelo.nitro" AND messageType < 16)${options.javaScript ? '' : ' AND category != "JavaScript"'}`
}

/** Formats a `log stream --style ndjson` line for the terminal: `[JS] info message`. */
export function formatAppLogLine(line: string): string | undefined {
  if (line.startsWith('{') === false) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(line)
  } catch {
    return undefined
  }
  const entry = logEntrySchema.safeParse(parsed)
  if (entry.success === false) return undefined
  const source = entry.data.category === 'JavaScript' ? 'JS' : 'macOS'
  return `[${source}] ${entry.data.messageType.toLowerCase()} ${entry.data.eventMessage}`
}

/**
 * Prints the app's unified log until the returned function is called.
 * Resolves once `log stream` is listening, so messages logged right after launch aren't missed.
 */
export async function streamAppLogs(executablePath: string, options: { javaScript: boolean }): Promise<() => void> {
  const controller = new AbortController()
  const logs = Bun.spawn(
    [
      '/usr/bin/log',
      'stream',
      '--style',
      'ndjson',
      '--level',
      'debug',
      '--type',
      'log',
      '--predicate',
      appLogPredicate(executablePath, options),
    ],
    { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', signal: controller.signal },
  )
  const errors = new Response(logs.stderr).text()
  const lines = createInterface({ input: Readable.from(logs.stdout) })[Symbol.asyncIterator]()

  // `log stream` prints a "Filtering the log data" line once it is listening.
  if ((await lines.next()).done === true) {
    throw new Error((await errors).trim() || 'Could not start the macOS log stream.')
  }

  const forward = async (): Promise<void> => {
    for await (const line of lines) {
      const formatted = formatAppLogLine(line)
      if (formatted !== undefined) console.log(formatted)
    }
    await logs.exited
    // A signal means the whole process group is shutting down (Ctrl+C), not that the stream failed.
    if (controller.signal.aborted === false && logs.signalCode === null) {
      throw new Error((await errors).trim() || 'The macOS log stream stopped.')
    }
  }
  forward().catch((error: unknown) => {
    if (controller.signal.aborted === false) console.error(error instanceof Error ? error.message : String(error))
  })
  // `log stream` only notices a closed pipe when it next writes, so stop it when the CLI exits for any reason.
  const stop = (): void => {
    process.off('exit', stop)
    controller.abort()
  }
  process.on('exit', stop)
  return stop
}

/**
 * Prints what `run` writes to the app's output file from now on, until the returned function is called.
 * Starts over when `run` replaces the file for a new launch.
 */
export function followAppOutput(path: string): () => void {
  let stopped = false
  const follow = async (): Promise<void> => {
    let inode: number | undefined
    let offset: number | undefined
    while (stopped === false) {
      try {
        const information = await stat(path)
        if (information.ino !== inode || information.size < (offset ?? 0)) {
          // Skip what an earlier session left in the file, but read a new launch's file from the start.
          offset = inode === undefined && offset === undefined ? information.size : 0
          inode = information.ino
        }
        const start = offset ?? 0
        if (information.size > start) {
          const handle = await open(path, 'r')
          try {
            const buffer = Buffer.alloc(information.size - start)
            const { bytesRead } = await handle.read(buffer, 0, buffer.length, start)
            process.stdout.write(buffer.subarray(0, bytesRead))
            offset = start + bytesRead
          } finally {
            await handle.close()
          }
        }
      } catch (error) {
        if (isMissingFile(error) === false) throw error
        // No launch yet: read the file from the start once it appears.
        offset = 0
      }
      await Bun.sleep(250)
    }
  }
  follow().catch((error: unknown) => {
    console.error(`Stopped showing app output: ${error instanceof Error ? error.message : String(error)}`)
  })
  return () => {
    stopped = true
  }
}
