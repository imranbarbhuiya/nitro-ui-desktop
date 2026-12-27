import { constants } from 'node:os'
import { showAll, type SuccessOutputFilter } from './toolOutput'

interface RunOptions {
  cwd: string
  env?: Record<string, string | undefined>
  /** Print each command before running it, and everything quiet tools print. */
  verbose?: boolean
}

/** The tool's name for messages: `actool` rather than `xcrun` for `xcrun actool ...`. */
export function toolName(command: readonly string[]): string {
  const [first, second] = command
  if (first === 'xcrun' && second !== undefined && second.startsWith('-') === false) return second
  return first ?? ''
}

/** A tool that ran and exited with a non-zero status, as opposed to one that couldn't be started. */
export class CommandFailedError extends Error {
  constructor(command: readonly string[], status: number) {
    super(`${toolName(command)} exited with status ${status}: ${command.join(' ')}`)
    this.name = 'CommandFailedError'
  }
}

export const FORWARDED_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const

/**
 * Sends the signals that would stop the CLI to `child` instead, so the child shuts down on its own terms and the CLI
 * can wait for it and exit with its status. Returns a function that stops forwarding.
 */
export function forwardSignals(child: { kill(signal: NodeJS.Signals): void }): () => void {
  const handlers = FORWARDED_SIGNALS.map((signal) => {
    const handler = (): void => {
      try {
        child.kill(signal)
      } catch {
        // The child already exited.
      }
    }
    process.on(signal, handler)
    return { signal: signal, handler: handler }
  })
  return () => {
    for (const { signal, handler } of handlers) process.off(signal, handler)
  }
}

/**
 * Ends `child` with one SIGTERM on the first signal that would stop the CLI. For the dev server, which handles each
 * signal once: in a terminal Ctrl+C reaches it too, and a second one would cut its cleanup short. Returns a function
 * that undoes it.
 */
export function stopOnSignals(child: { kill(signal: NodeJS.Signals): void }): () => void {
  let stopping = false
  const stop = (): void => {
    if (stopping) return
    stopping = true
    child.kill('SIGTERM')
  }
  for (const signal of FORWARDED_SIGNALS) process.on(signal, stop)
  return () => {
    for (const signal of FORWARDED_SIGNALS) process.off(signal, stop)
  }
}

/**
 * Makes the signals that would kill the CLI end it through `process.exit` instead, so its `exit` listeners run:
 * a signal's default action ends the process without them. Returns a function that undoes it.
 */
export function exitOnSignals(): () => void {
  const handlers = FORWARDED_SIGNALS.map((signal) => {
    const handler = (): void => process.exit(128 + (constants.signals[signal] ?? 0))
    process.on(signal, handler)
    return { signal: signal, handler: handler }
  })
  return () => {
    for (const { signal, handler } of handlers) process.off(signal, handler)
  }
}

/** Runs a command with its output streamed to the terminal. */
export async function run(command: string[], options: RunOptions): Promise<void> {
  if (options.verbose === true) console.log(`$ ${command.join(' ')}`)
  const child = Bun.spawn(command, {
    cwd: options.cwd,
    env: options.env ?? process.env,
    stdin: 'inherit',
    stdout: 'inherit',
    stderr: 'inherit',
  })
  const status = await child.exited
  if (status !== 0) throw new CommandFailedError(command, status)
}

async function readInterleaved(streams: ReadableStream<Uint8Array>[]): Promise<string> {
  const chunks: string[] = []
  await Promise.all(
    streams.map(async (stream) => {
      const decoder = new TextDecoder()
      for await (const chunk of stream) chunks.push(decoder.decode(chunk, { stream: true }))
      chunks.push(decoder.decode())
    }),
  )
  return chunks.join('')
}

/**
 * Runs a tool whose successful output is mostly noise. On success it prints only what `filter` keeps
 * (everything with `verbose`); on failure it prints the tool's full output before throwing.
 */
export async function runQuiet(
  command: string[],
  options: RunOptions & { filter?: SuccessOutputFilter },
): Promise<void> {
  if (options.verbose === true) console.log(`$ ${command.join(' ')}`)
  const child = Bun.spawn(command, {
    cwd: options.cwd,
    env: options.env ?? process.env,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [output, status] = await Promise.all([readInterleaved([child.stdout, child.stderr]), child.exited])
  if (status !== 0) {
    if (output.trim() !== '') console.error(output.trimEnd())
    throw new CommandFailedError(command, status)
  }
  const shown = options.verbose === true ? showAll(output) : (options.filter ?? showAll)(output)
  if (shown !== '') console.log(shown)
}

/**
 * Runs a tool with its output captured instead of shown, calling `onLine` for each line as it arrives.
 * Returns the exit status and the output of both streams, line by line in arrival order.
 */
export async function runLines(
  command: string[],
  options: RunOptions & { onLine: (line: string) => void },
): Promise<{ status: number; output: string }> {
  if (options.verbose === true) console.log(`$ ${command.join(' ')}`)
  const child = Bun.spawn(command, {
    cwd: options.cwd,
    env: options.env ?? process.env,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const lines: string[] = []
  const take = (line: string) => {
    lines.push(line)
    options.onLine(line)
  }
  const read = async (stream: ReadableStream<Uint8Array>) => {
    const decoder = new TextDecoder()
    let pending = ''
    for await (const chunk of stream) {
      const parts = (pending + decoder.decode(chunk, { stream: true })).split('\n')
      pending = parts.pop() ?? ''
      for (const part of parts) take(part)
    }
    pending += decoder.decode()
    if (pending !== '') take(pending)
  }
  const [status] = await Promise.all([child.exited, read(child.stdout), read(child.stderr)])
  return { status: status, output: lines.join('\n') }
}

export async function runCapture(
  command: string[],
  options: {
    cwd: string
    env?: Record<string, string | undefined>
  },
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const child = Bun.spawn(command, {
    cwd: options.cwd,
    env: options.env ?? process.env,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  return { stdout: stdout, stderr: stderr, exitCode: exitCode }
}
