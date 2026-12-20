import { describe, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { emitKeypressEvents } from 'node:readline'
import { PassThrough } from 'node:stream'
import {
  addHelpLines,
  createKeyCommandRunner,
  interceptHelp,
  interceptKeypresses,
  keypressText,
  removeHelpLines,
  startKeyCommand,
  type KeyCommandProcess,
} from '../src/devServerKeys'

/** The key object `node:readline` passes with a `keypress` event. */
function key(name: string, modifiers: { ctrl?: boolean; meta?: boolean; shift?: boolean } = {}): Record<string, unknown> {
  return { sequence: name, name: name.toLowerCase(), ctrl: false, meta: false, shift: false, ...modifiers }
}

// The dev server's key list at NitroUI 0.6.1, without the logo above it.
const help = `
  › NitroUI waiting on http://localhost:8081

  i        Build and open iOS
  shift+i  Open iOS without building
  a        Build and open Android
  shift+a  Open Android without building
  r        Reload apps
  m        Toggle dev menu
  c        Clear terminal
  ?        Show help
  q        Quit (or Ctrl+C)
`

const macKeys = [
  { label: 'd', description: 'Build and open macOS' },
  { label: 'shift+d', description: 'Open macOS without building' },
]

describe('keypressText', () => {
  test('is the character of a plain key, and the capital with shift', () => {
    expect(keypressText('d', key('d'))).toBe('d')
    expect(keypressText('D', key('D', { shift: true }))).toBe('D')
    expect(keypressText('?', key('?'))).toBe('?')
  })

  test('is undefined with Ctrl or Option, for named keys, and for anything that is not one character', () => {
    expect(keypressText('\u0004', key('d', { ctrl: true }))).toBeUndefined()
    expect(keypressText('d', key('d', { meta: true }))).toBeUndefined()
    // readline passes no text with an escape sequence such as Option+d or an arrow key.
    expect(keypressText(undefined, key('d', { meta: true }))).toBeUndefined()
    expect(keypressText(undefined, key('up'))).toBeUndefined()
    expect(keypressText('dd', undefined)).toBeUndefined()
    expect(keypressText(7, undefined)).toBeUndefined()
  })

  test('accepts a missing key object', () => {
    expect(keypressText('d', undefined)).toBe('d')
  })
})

describe('interceptKeypresses', () => {
  function setUp(taken: readonly string[]) {
    const stream = new EventEmitter()
    const handled: string[] = []
    const heard: unknown[][] = []
    stream.on('keypress', (...args: unknown[]) => heard.push(args))
    const restore = interceptKeypresses(stream, (text) => {
      if (taken.includes(text) === false) return false
      handled.push(text)
      return true
    })
    return { stream: stream, handled: handled, heard: heard, restore: restore }
  }

  test('takes its keys from listeners attached before and after it', () => {
    const { stream, handled, heard } = setUp(['d', 'D'])
    const later: unknown[][] = []
    stream.on('keypress', (...args: unknown[]) => later.push(args))

    expect(stream.emit('keypress', 'd', key('d'))).toBe(true)
    expect(stream.emit('keypress', 'D', key('D', { shift: true }))).toBe(true)

    expect(handled).toEqual(['d', 'D'])
    expect(heard).toEqual([])
    expect(later).toEqual([])
  })

  test('passes every other key through with its arguments', () => {
    const { stream, handled, heard } = setUp(['d', 'D'])
    const keys: [unknown, Record<string, unknown>][] = [
      ['r', key('r')],
      ['m', key('m')],
      ['q', key('q')],
      ['?', key('?')],
      ['i', key('i')],
      ['\u0003', key('c', { ctrl: true })],
      ['\u0004', key('d', { ctrl: true })],
      [undefined, key('d', { meta: true })],
    ]
    for (const [text, pressed] of keys) expect(stream.emit('keypress', text, pressed)).toBe(true)

    expect(handled).toEqual([])
    expect(heard).toEqual(keys)
  })

  test('leaves other events alone and keeps what emit returns', () => {
    const { stream, handled } = setUp(['d'])
    const data: unknown[] = []
    stream.on('data', (chunk: unknown) => data.push(chunk))

    expect(stream.emit('data', 'd')).toBe(true)
    expect(stream.emit('end')).toBe(false)

    expect(data).toEqual(['d'])
    expect(handled).toEqual([])
  })

  test('takes keys that node:readline reads from a stream', async () => {
    // The dev server gets its keys from readline's emitKeypressEvents, which must deliver them through `emit`.
    const stream = new PassThrough()
    const taken: string[] = []
    const heard: unknown[] = []
    interceptKeypresses(stream, (text) => {
      if (text !== 'd' && text !== 'D') return false
      taken.push(text)
      return true
    })
    emitKeypressEvents(stream)
    stream.on('keypress', (text: unknown) => heard.push(text))
    // d, shift+d, Ctrl+D, Option+d, r.
    for (const input of ['d', 'D', '\x04', '\x1bd', 'r']) {
      stream.write(input)
      await Bun.sleep(0)
    }
    for (let attempt = 0; attempt < 100 && heard.length < 3; attempt += 1) await Bun.sleep(10)
    expect(taken).toEqual(['d', 'D'])
    expect(heard.at(0)).toBe('\x04')
    expect(heard.at(-1)).toBe('r')
    expect(heard).not.toContain('d')
    expect(heard).not.toContain('D')
    stream.destroy()
  })

  test('stops intercepting when restored', () => {
    const { stream, handled, heard, restore } = setUp(['d'])
    restore()
    stream.emit('keypress', 'd', key('d'))
    expect(handled).toEqual([])
    expect(heard).toHaveLength(1)
  })
})

describe('addHelpLines', () => {
  test('adds the keys after the iOS keys, aligned with the others', () => {
    expect(addHelpLines(help, macKeys)).toBe(
      help.replace(
        '  shift+i  Open iOS without building\n',
        '  shift+i  Open iOS without building\n  d        Build and open macOS\n  shift+d  Open macOS without building\n',
      ),
    )
  })

  test('adds them above "Show help" when the list has no iOS keys', () => {
    const withoutIOS = help.replace(/^ {2}(?:shift\+)?i .*\n/gm, '')
    expect(addHelpLines(withoutIOS, macKeys)).toBe(
      withoutIOS.replace('  ?        Show help', '  d        Build and open macOS\n  shift+d  Open macOS without building\n  ?        Show help'),
    )
  })

  test("doesn't repeat a key the dev server lists itself", () => {
    const upstream = help.replace(
      '  a        Build and open Android\n',
      '  d        Build and open on this Mac\n  shift+d  Open on this Mac without building\n  a        Build and open Android\n',
    )
    expect(addHelpLines(upstream, macKeys)).toBe(upstream)
    const onlyBuild = help.replace('  a        Build and open Android\n', '  d        Build and open on this Mac\n  a        Build and open Android\n')
    expect(addHelpLines(onlyBuild, macKeys)).toBe(
      onlyBuild.replace('  shift+i  Open iOS without building\n', '  shift+i  Open iOS without building\n  shift+d  Open macOS without building\n'),
    )
  })

  test('leaves other output alone', () => {
    for (const text of ['Reload requested.', 'Update ready.', '', '  d  \n  i  not the key list']) {
      expect(addHelpLines(text, macKeys)).toBe(text)
    }
  })
})

describe('removeHelpLines', () => {
  test('takes the named keys out of the key list, and leaves other output alone', () => {
    expect(removeHelpLines(help, ['i', 'shift+i', 'a', 'shift+a'])).toBe(
      help.replace(/^ {2}(?:shift\+)?[ia] .*\n/gm, ''),
    )
    expect(removeHelpLines(help, [])).toBe(help)
    for (const text of ['Reload requested.', '  i        Build and open iOS']) {
      expect(removeHelpLines(text, ['i'])).toBe(text)
    }
  })
})

describe('interceptHelp', () => {
  test('rewrites the help and passes everything else through', () => {
    const printed: unknown[][] = []
    const target = { log: (...args: unknown[]) => void printed.push(args) }
    const restore = interceptHelp(target, macKeys)

    target.log(help)
    target.log('Reload requested.')
    target.log('%s and %s', help, 2)
    const error = new Error('build failed')
    target.log(error)
    restore()
    target.log(help)

    expect(printed).toEqual([[addHelpLines(help, macKeys)], ['Reload requested.'], ['%s and %s', help, 2], [error], [help]])
  })

  test('puts the added keys where the removed iOS keys were', () => {
    const printed: unknown[][] = []
    const target = { log: (...args: unknown[]) => void printed.push(args) }
    interceptHelp(target, macKeys, ['i', 'shift+i', 'a', 'shift+a'])
    target.log(help)
    expect(printed).toEqual([
      [
        help
          .replace('  i        Build and open iOS\n  shift+i  Open iOS without building\n', '  d        Build and open macOS\n  shift+d  Open macOS without building\n')
          .replace('  a        Build and open Android\n  shift+a  Open Android without building\n', ''),
      ],
    ])
  })
})

describe('createKeyCommandRunner', () => {
  function setUp() {
    const started: { command: string[]; finish: () => void; fail: () => void; stopped: number }[] = []
    const runner = createKeyCommandRunner((command): KeyCommandProcess => {
      const { promise, resolve, reject } = Promise.withResolvers<void>()
      const entry = { command: command, finish: resolve, fail: () => reject(new Error('failed')), stopped: 0 }
      started.push(entry)
      return { exited: promise, stop: () => void (entry.stopped += 1) }
    })
    return { started: started, runner: runner }
  }

  test('refuses a second command while one runs, and runs the next once it is done', async () => {
    const { started, runner } = setUp()
    expect(runner.run(['build'])).toBe(true)
    expect(runner.run(['launch'])).toBe(false)
    expect(runner.run(['build'])).toBe(false)
    expect(started.map((entry) => entry.command)).toEqual([['build']])

    started[0]?.finish()
    await Bun.sleep(0)
    expect(runner.run(['launch'])).toBe(true)
    expect(started.map((entry) => entry.command)).toEqual([['build'], ['launch']])
  })

  test('runs again after a command that failed', async () => {
    const { started, runner } = setUp()
    runner.run(['build'])
    started[0]?.fail()
    await Bun.sleep(0)
    expect(runner.run(['build'])).toBe(true)
  })

  test('stop stops the running command, and nothing when none runs', async () => {
    const { started, runner } = setUp()
    runner.stop()
    runner.run(['build'])
    runner.stop()
    expect(started[0]?.stopped).toBe(1)

    started[0]?.finish()
    await Bun.sleep(0)
    runner.stop()
    expect(started[0]?.stopped).toBe(1)
  })
})

describe('startKeyCommand', () => {
  const isRunning = (pid: number): boolean => {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }

  test.skipIf(process.platform === 'win32')('stop ends the command and the processes it started', async () => {
    const pidFile = join(tmpdir(), `nitro-key-command-${process.pid}.pid`)
    // The shell starts a child of its own, like `run` starts a compiler, and waits for it.
    const command = startKeyCommand(['/bin/sh', '-c', `sleep 30 & echo $! > ${JSON.stringify(pidFile)}; wait`], {
      cwd: import.meta.dir,
      env: process.env,
    })
    try {
      let grandchild = 0
      for (let attempt = 0; attempt < 100 && grandchild === 0; attempt += 1) {
        await Bun.sleep(20)
        // The file exists before the shell has written the PID to it.
        grandchild = Number(await Bun.file(pidFile).text().catch(() => ''))
      }
      expect(grandchild).toBeGreaterThan(0)
      expect(isRunning(grandchild)).toBe(true)

      command.stop()
      await command.exited
      for (let attempt = 0; attempt < 50 && isRunning(grandchild); attempt += 1) await Bun.sleep(20)
      expect(isRunning(grandchild)).toBe(false)
      // Stopping again after it exited is harmless.
      command.stop()
    } finally {
      await rm(pidFile, { force: true })
    }
  })

  test.skipIf(process.platform === 'win32')('settles when the command exits on its own', async () => {
    const command = startKeyCommand(['/usr/bin/true'], { cwd: import.meta.dir, env: process.env })
    await command.exited
    command.stop()
  })

  test.skipIf(process.platform !== 'win32')('stop ends the command and the processes it started on Windows', async () => {
    const pidFile = join(tmpdir(), `nitro-key-command-${process.pid}.pid`)
    // The command starts a child of its own, like `run` starts a compiler, and waits for it.
    const child = `const c = Bun.spawn([process.execPath, '-e', 'await Bun.sleep(30000)']); await Bun.write(${JSON.stringify(pidFile)}, String(c.pid)); await c.exited`
    const command = startKeyCommand([process.execPath, '-e', child], { cwd: import.meta.dir, env: process.env })
    try {
      let grandchild = 0
      for (let attempt = 0; attempt < 250 && grandchild === 0; attempt += 1) {
        await Bun.sleep(20)
        grandchild = Number(await Bun.file(pidFile).text().catch(() => ''))
      }
      expect(grandchild).toBeGreaterThan(0)
      expect(isRunning(grandchild)).toBe(true)

      command.stop()
      await command.exited
      for (let attempt = 0; attempt < 250 && isRunning(grandchild); attempt += 1) await Bun.sleep(20)
      expect(isRunning(grandchild)).toBe(false)
      command.stop()
    } finally {
      await rm(pidFile, { force: true })
    }
  })

  test.skipIf(process.platform !== 'win32')('settles when the command exits on its own on Windows', async () => {
    const command = startKeyCommand([process.execPath, '-e', '0'], { cwd: import.meta.dir, env: process.env })
    await command.exited
    command.stop()
  })
})
