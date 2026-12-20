import { spawn } from 'node:child_process'

/** A key the CLI adds to the NitroUI dev server's terminal, and the command it runs. */
export interface DevServerKey {
  /** The character the terminal sends: `d`, or `D` for shift+d. */
  text: string
  /** How the help names the key, such as `shift+d`. */
  label: string
  description: string
  command: string[]
}

/** The character a `keypress` event carries, or `undefined` for a named key or one pressed with Ctrl or Option. */
export function keypressText(text: unknown, key: unknown): string | undefined {
  if (typeof text !== 'string' || text.length !== 1) return undefined
  if (typeof key === 'object' && key !== null) {
    if ('ctrl' in key && key.ctrl === true) return undefined
    if ('meta' in key && key.meta === true) return undefined
  }
  return text
}

interface KeypressSource {
  emit(event: string | symbol, ...args: unknown[]): boolean
}

/**
 * Hands each `keypress` event on `stream` to `handle` first. A key `handle` returns `true` for never reaches the
 * stream's listeners; every other key and event is emitted unchanged. Returns a function that undoes it.
 *
 * The NitroUI dev server reads keys with a fixed list of `if`s and has no way to add one, so the CLI takes its keys
 * before the dev server's listener sees them. It doesn't matter which of the two is set up first.
 */
export function interceptKeypresses(stream: KeypressSource, handle: (text: string) => boolean): () => void {
  const emit = stream.emit
  const intercepting: KeypressSource['emit'] = function (this: unknown, event, ...args) {
    if (event === 'keypress') {
      const text = keypressText(args[0], args[1])
      if (text !== undefined && handle(text)) return true
    }
    return emit.call(this, event, ...args)
  }
  stream.emit = intercepting
  return () => {
    if (stream.emit === intercepting) stream.emit = emit
  }
}

function helpLine(key: Pick<DevServerKey, 'label' | 'description'>): string {
  // The dev server's help pads its keys to this width: `  shift+i  Open iOS without building`.
  return `  ${key.label.padEnd(9)}${key.description}`
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Adds a line per key to the dev server's key list, after its iOS keys. Text that isn't the key list is returned
 * unchanged, and so is a key the list already has, as when a later bundler handles the same key itself.
 */
export function addHelpLines(text: string, keys: readonly Pick<DevServerKey, 'label' | 'description'>[]): string {
  const lines = text.split('\n')
  const showHelp = lines.findIndex((line) => /^ {2}\?\s+Show help\s*$/.test(line))
  if (showHelp === -1) return text
  const missing = keys.filter((key) => lines.some((line) => new RegExp(`^ {2}${escapeRegExp(key.label)}\\s`).test(line)) === false)
  if (missing.length === 0) return text
  const lastIOSKey = lines.findLastIndex((line) => /^ {2}(?:shift\+)?i\s/.test(line))
  const insertAt = lastIOSKey === -1 ? showHelp : lastIOSKey + 1
  return lines.toSpliced(insertAt, 0, ...missing.map(helpLine)).join('\n')
}

/**
 * Takes the lines of the keys labelled `labels` out of the dev server's key list. Text that isn't the key list is
 * returned unchanged.
 */
export function removeHelpLines(text: string, labels: readonly string[]): string {
  const lines = text.split('\n')
  if (labels.length === 0 || lines.some((line) => /^ {2}\?\s+Show help\s*$/.test(line)) === false) return text
  return lines.filter((line) => labels.some((label) => new RegExp(`^ {2}${escapeRegExp(label)}\\s`).test(line)) === false).join('\n')
}

/** A dev server key the CLI takes and refuses, printing `message` instead: a platform this dev server can't build. */
export interface RefusedDevServerKey {
  /** The character the terminal sends: `i`, or `I` for shift+i. */
  text: string
  /** How the dev server's help names the key, such as `shift+i`: that line is taken out of the help. */
  label: string
  message: string
}

interface LogTarget {
  log(...args: unknown[]): void
}

/**
 * Adds the keys to the dev server's help whenever it prints it, and takes the lines labelled `removed` out. Returns a
 * function that undoes it.
 */
export function interceptHelp(target: LogTarget, keys: readonly Pick<DevServerKey, 'label' | 'description'>[], removed: readonly string[] = []): () => void {
  const log = target.log
  const intercepting: LogTarget['log'] = function (this: unknown, ...args) {
    const [first, ...rest] = args
    // Added first, after the iOS keys, then those go: the new keys take their place.
    if (typeof first === 'string' && rest.length === 0) return log.call(this, removeHelpLines(addHelpLines(first, keys), removed))
    return log.call(this, ...args)
  }
  target.log = intercepting
  return () => {
    if (target.log === intercepting) target.log = log
  }
}

/** A command started for a key. */
export interface KeyCommandProcess {
  /** Settles when the command and its output are done. */
  exited: Promise<unknown>
  /** Stops the command and everything it started. */
  stop(): void
}

/**
 * Runs one key command at a time. `run` starts the command and returns `true`, or returns `false` without starting
 * anything while an earlier one is still running. `stop` stops the running command, if any.
 */
export function createKeyCommandRunner(start: (command: string[]) => KeyCommandProcess): {
  run(command: string[]): boolean
  stop(): void
} {
  let running: KeyCommandProcess | undefined
  return {
    run(command) {
      if (running !== undefined) return false
      const started = start(command)
      running = started
      const finish = (): void => {
        if (running === started) running = undefined
      }
      started.exited.then(finish, finish)
      return true
    },
    stop() {
      running?.stop()
    },
  }
}

/**
 * Starts a command that prints to this terminal and reads nothing from it, so the dev server keeps the keyboard.
 * It leads its own process group where the platform has them, and `stop` signals the whole group: the command's own
 * child processes (a bundler, a build) would otherwise outlive it. Compiler jobs a build has already started are in
 * groups of their own and finish what they are compiling. Windows has no process groups to signal: there `stop` ends
 * the command's process tree with `taskkill /T`.
 */
export function startKeyCommand(command: string[], options: { cwd: string; env: Record<string, string | undefined> }): KeyCommandProcess {
  const [executable, ...args] = command
  if (executable === undefined) throw new Error('Internal error: empty key command.')
  const ownGroup = process.platform !== 'win32'
  const child = spawn(executable, args, {
    cwd: options.cwd,
    env: options.env,
    detached: ownGroup,
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  let done = false
  const exited = new Promise<void>((resolve) => {
    const finish = (): void => {
      done = true
      resolve()
    }
    child.once('exit', finish)
    child.once('error', (error) => {
      console.error(`Could not run ${executable}: ${error.message}`)
      finish()
    })
  })
  return {
    exited: exited,
    stop() {
      if (done || child.pid === undefined) return
      try {
        if (ownGroup) process.kill(-child.pid, 'SIGTERM')
        else spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).once('error', () => {})
      } catch {
        // It exited in the meantime.
      }
    },
  }
}

/**
 * Adds `keys` to the dev server running in this process: each key runs its command, one at a time, and shows in the
 * dev server's help. The `refused` keys leave its help, and pressing one prints its message instead of reaching the dev
 * server. Without a terminal, where the dev server reads no keys, only the refused keys' lines go. The running command
 * is stopped when the dev server exits.
 */
export function installDevServerKeys(options: {
  keys: readonly DevServerKey[]
  refused?: readonly RefusedDevServerKey[]
  /** Printed when a key is pressed while an earlier command is still running. */
  busyMessage: string
  cwd: string
  env: Record<string, string | undefined>
}): void {
  const { keys, refused = [], busyMessage, cwd, env } = options
  const removed = refused.map((key) => key.label)
  if (process.stdin.isTTY !== true) {
    // Without a terminal the keys do nothing: the help leaves out only the refused ones, and is left alone without them.
    if (removed.length > 0) interceptHelp(console, [], removed)
    return
  }
  const runner = createKeyCommandRunner((command) => startKeyCommand(command, { cwd: cwd, env: env }))
  interceptKeypresses(process.stdin, (text) => {
    const refusal = refused.find((candidate) => candidate.text === text)
    if (refusal !== undefined) {
      console.log(refusal.message)
      return true
    }
    const key = keys.find((candidate) => candidate.text === text)
    if (key === undefined) return false
    if (runner.run(key.command) === false) console.log(busyMessage)
    return true
  })
  interceptHelp(console, keys, removed)
  // The dev server quits with process.exit, which runs this. A closed terminal ends it without running exit
  // listeners, and the command is in another process group, so it wouldn't get the terminal's SIGHUP either.
  process.on('exit', runner.stop)
  process.on('SIGHUP', () => process.exit(129))
  // The dev server closes on the first SIGINT or SIGTERM and lets a second one kill it, which runs no exit listeners.
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, runner.stop)
}
