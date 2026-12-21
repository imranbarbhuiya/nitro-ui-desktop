import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { closeSync, writeSync } from 'node:fs'
import { appendFile, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { runCapture } from '#tooling/run'
import { serveOnHost } from '../src/loopbackServer'
import {
  assertDevServerReachable,
  checkDevServer,
  effectiveServerURL,
  launchArguments,
  normalizedServerURL,
  openFreshLog,
  parseServerURL,
  redactServerURL,
  serverFileURL,
} from '../src/runApp'
import { assertPortAvailable, followAppLog, requestedPort } from '../src/start'
import { devServerURL, launchCommand, launchKeys, REFUSED_KEYS, START_PORT_VARIABLE, START_ROOT_VARIABLE } from '../src/startKeys'

async function until(check: () => boolean, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (check() === false) {
    if (Date.now() > deadline) throw new Error('Timed out')
    await Bun.sleep(20)
  }
}

describe('start', () => {
  test('uses --port, else the port of NITRO_DEV_SERVER_URL, else 8081', () => {
    // The warnings for the refused values are the next test's.
    const quiet = () => {}
    expect(requestedPort(9000, 'http://127.0.0.1:7000', quiet)).toBe(9000)
    expect(requestedPort(undefined, 'http://127.0.0.1:7000', quiet)).toBe(7000)
    expect(requestedPort(undefined, 'http://127.0.0.1', quiet)).toBe(8081)
    // Without a scheme, as run and the app read it.
    expect(requestedPort(undefined, '127.0.0.1:7000', quiet)).toBe(7000)
    expect(requestedPort(undefined, 'localhost:7000/', quiet)).toBe(7000)
    expect(requestedPort(undefined, 'http://user@127.0.0.1:7000', quiet)).toBe(8081)
    expect(requestedPort(undefined, 'not a url', quiet)).toBe(8081)
    expect(requestedPort(undefined, undefined, quiet)).toBe(8081)
  })

  test('warns, naming the value, when NITRO_DEV_SERVER_URL is one run refuses', () => {
    const warnings: string[] = []
    const warn = (message: string) => warnings.push(message)
    expect(requestedPort(undefined, 'not a url', warn)).toBe(8081)
    expect(requestedPort(undefined, 'http://user@127.0.0.1:7000', warn)).toBe(8081)
    expect(warnings).toHaveLength(2)
    expect(warnings[0]).toContain('NITRO_DEV_SERVER_URL is "not a url"')
    expect(warnings[0]).toContain('port 8081')
    // The value without its user info, which may hold a password.
    expect(warnings[1]).toContain('"http://***@127.0.0.1:7000"')
    expect(warnings[1]).not.toContain('user@')
    // Nothing to say for an address run takes, for none, or with --port.
    expect(requestedPort(undefined, '127.0.0.1:7000', warn)).toBe(7000)
    expect(requestedPort(undefined, undefined, warn)).toBe(8081)
    expect(requestedPort(9000, 'not a url', warn)).toBe(9000)
    expect(warnings).toHaveLength(2)
  })

  test('refuses a port another server holds on 127.0.0.1 or on ::1, where localhost goes first', async () => {
    for (const hostname of ['127.0.0.1', '::1']) {
      const other = Bun.listen({ hostname: hostname, port: 0, socket: { data() {} } })
      try {
        // Refused, whatever Bun's own message for the held port is on this PC.
        await expect(assertPortAvailable(other.port)).rejects.toThrow()
      } finally {
        other.stop(true)
      }
    }
    const free = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
    const port = free.port
    free.stop(true)
    await expect(assertPortAvailable(port)).resolves.toBeUndefined()
  })

  test('refuses a port held on ::1 when Bun says only "Failed to listen", and allows it on a PC without IPv6', async () => {
    const stopped = { stop() {} }
    // ::1 there, the port held on it: the message names no cause.
    const held = (hostname: string, port: number) => {
      if (hostname === '::1' && port === 9000) throw new Error('Failed to listen at ::1')
      return stopped
    }
    await expect(assertPortAvailable(9000, held)).rejects.toThrow('Port 9000 is already in use')
    // No ::1 at all: every port fails there the same way.
    const noIPv6 = (hostname: string) => {
      if (hostname === '::1') throw new Error('Failed to listen at ::1')
      return stopped
    }
    await expect(assertPortAvailable(9000, noIPv6)).resolves.toBeUndefined()
    // On 127.0.0.1, "Failed to listen" is the held port too.
    const heldOnV4 = (hostname: string) => {
      if (hostname === '127.0.0.1') throw new Error('Failed to listen at 127.0.0.1')
      return stopped
    }
    await expect(assertPortAvailable(9000, heldOnV4)).rejects.toThrow('Port 9000 is already in use')
  })

  test('d builds and opens the app against its own loopback server, shift+d only opens it', () => {
    expect(devServerURL(8081)).toBe('http://127.0.0.1:8081')
    const keys = launchKeys({ bun: 'bun.exe', cli: 'cli.ts', root: 'C:\\My App', port: '9000' })
    expect(keys.map((key) => [key.text, key.label])).toEqual([
      ['d', 'd'],
      ['D', 'shift+d'],
    ])
    expect(keys[0]!.command).toEqual(['bun.exe', 'cli.ts', 'run', '--root', 'C:\\My App', '--server', 'http://127.0.0.1:9000'])
    expect(keys[1]!.command).toEqual(launchCommand({ bun: 'bun.exe', cli: 'cli.ts', root: 'C:\\My App', port: '9000', skipBuild: true }))
    expect(keys[1]!.command.at(-1)).toBe('--skip-build')
  })

  test('takes the iOS and Android keys out of the dev server, saying where those apps run', () => {
    expect(REFUSED_KEYS.map((key) => [key.text, key.label])).toEqual([
      ['i', 'i'],
      ['I', 'shift+i'],
      ['a', 'a'],
      ['A', 'shift+a'],
    ])
    expect(REFUSED_KEYS[1]!.message).toBe(
      '`shift+i` opens iOS, and this dev server builds Windows bundles only. Run iOS apps against `nitro-ui start` instead.',
    )
    expect(REFUSED_KEYS[2]!.message).toContain('Run Android apps against `nitro-ui start`')
  })

  test('the preload takes the iOS and Android keys out of the help without a terminal too', async () => {
    // The test's stdin is not a terminal: no key is taken, and the help still leaves out the keys it can't run.
    const help = ['  i  open iOS', '  shift+i  open iOS simulator', '  a  open Android', '  r  reload app', '  ?  Show help'].join('\n')
    const result = await runCapture([process.execPath, '--preload', resolve(import.meta.dir, '../src/preload.ts'), '-e', `console.log(${JSON.stringify(help)})`], {
      cwd: import.meta.dir,
      env: { ...process.env, [START_PORT_VARIABLE]: '8081', [START_ROOT_VARIABLE]: '' },
    })
    expect(result.stderr).toBe('')
    expect(result.stdout.trimEnd().split('\n')).toEqual(['  r  reload app', '  ?  Show help'])
  })

  test('makes Bun.serve listen on loopback unless the caller names an address', () => {
    const calls: unknown[] = []
    const fake = { serve: ((options: unknown) => calls.push(options)) as unknown as typeof Bun.serve }
    serveOnHost('127.0.0.1', fake)
    fake.serve({ port: 8081, fetch: () => new Response() })
    fake.serve({ port: 8082, hostname: '0.0.0.0', fetch: () => new Response() })
    expect(calls).toMatchObject([
      { port: 8081, hostname: '127.0.0.1' },
      { port: 8082, hostname: '0.0.0.0' },
    ])
  })

  test('a server started through the preload patch listens on 127.0.0.1', () => {
    const bun = { serve: Bun.serve }
    serveOnHost('127.0.0.1', bun)
    const server = bun.serve({ port: 0, fetch: () => new Response('ok') })
    try {
      expect(server.hostname).toBe('127.0.0.1')
    } finally {
      server.stop(true)
    }
  })

  describe('follows the app log', () => {
    let directory: string
    beforeEach(async () => {
      directory = await mkdtemp(join(tmpdir(), 'nitro-ui-windows-start-'))
    })
    afterEach(async () => {
      await rm(directory, { recursive: true, force: true })
    })

    test('from where it is, and from the start again when the app writes a new log', async () => {
      const log = join(directory, 'app.log')
      await writeFile(log, 'an earlier session\n')
      let output = ''
      const stop = followAppLog(log, (text) => {
        output += text
      })
      try {
        // Lines written before the first poll count as the earlier session: keep writing until they come through.
        let written = 0
        await until(() => {
          written += 1
          void appendFile(log, `line ${written}\n`)
          return output.includes('line ')
        })
        expect(output).not.toContain('an earlier session')
        await writeFile(log, 'new\n')
        await until(() => output.includes('new\n'))
      } finally {
        stop()
      }
    })

    test('reads a new log from the start even when it is already longer than the old one', async () => {
      const log = join(directory, 'app.log')
      await writeFile(log, 'an earlier session\n')
      let output = ''
      const stop = followAppLog(log, (text) => {
        output += text
      })
      try {
        let written = 0
        await until(() => {
          written += 1
          void appendFile(log, `line ${written}\n`)
          return output.includes('line ')
        })
        await Bun.sleep(300)
        // The next launch's log, past the old one's length before the follower looks again (nothing awaits in between).
        const fresh = `the next launch\n${'x'.repeat(200)}\n`
        const descriptor = openFreshLog(log)
        writeSync(descriptor, fresh)
        closeSync(descriptor)
        await until(() => output.endsWith('x\n'))
        expect(output).toContain(fresh)
      } finally {
        stop()
      }
    })

    // One test for each: each polls for about 2 s, near Bun's 5 s limit together on a slow runner.
    for (const ids of ['changing', 'zero'] as const) {
      test(`prints each line once where the file ID ${ids === 'zero' ? 'is 0' : 'changes at every look'}`, async () => {
        const log = join(directory, `${ids}.log`)
        await writeFile(log, '')
        let next = 1n
        const statFile = async (file: string) => {
          const info = await stat(file, { bigint: true })
          return { size: info.size, ino: ids === 'zero' ? 0n : next++ }
        }
        let output = ''
        const stop = followAppLog(log, (text) => (output += text), statFile)
        try {
          for (let line = 1; line <= 5; line += 1) {
            await appendFile(log, `line ${line}\n`)
            await until(() => output.includes(`line ${line}\n`))
          }
          // Several polls more with nothing new: nothing is printed again.
          await Bun.sleep(800)
          expect(output).toBe('line 1\nline 2\nline 3\nline 4\nline 5\n')
        } finally {
          stop()
        }
      }, 20_000)
    }

    test('waits for a log that is not there yet', async () => {
      const log = join(directory, 'later.log')
      let output = ''
      // The log is written after the follower's first look found none: a log already there at that look is an earlier
      // session's, and its text is not printed.
      let looked = false
      const stop = followAppLog(
        log,
        (text) => {
          output += text
        },
        async (file) => {
          try {
            return await stat(file, { bigint: true })
          } finally {
            looked = true
          }
        },
      )
      try {
        await until(() => looked)
        await writeFile(log, 'hello\n')
        await until(() => output === 'hello\n')
      } finally {
        stop()
      }
    })
  })
})

describe('run against the dev server', () => {
  test("says this app's start is still starting rather than not running", async () => {
    const listener = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
    const closed = `http://127.0.0.1:${listener.port}`
    listener.stop(true)
    await expect(assertDevServerReachable(closed, async () => true)).rejects.toThrow(/is still starting/)
    await expect(assertDevServerReachable(closed, async () => false)).rejects.toThrow(/Dev server is not running at .*Start it with `nitro-ui-windows start`, /)
  })

  test('uses --server, else NITRO_DEV_SERVER_URL, else the default loopback server', () => {
    expect(effectiveServerURL('http://127.0.0.1:9000', { NITRO_DEV_SERVER_URL: 'http://127.0.0.1:7000' })).toBe('http://127.0.0.1:9000')
    expect(effectiveServerURL(undefined, { NITRO_DEV_SERVER_URL: 'http://127.0.0.1:7000' })).toBe('http://127.0.0.1:7000')
    expect(effectiveServerURL(undefined, {})).toBe('http://127.0.0.1:8081')
  })

  test('takes http and https server URLs only, and an address without a scheme as http', () => {
    expect(parseServerURL('http://127.0.0.1:8081').port).toBe('8081')
    expect(parseServerURL('127.0.0.1:8081').href).toBe('http://127.0.0.1:8081/')
    expect(() => parseServerURL('ftp://127.0.0.1')).toThrow(/Invalid dev server URL/)
    expect(() => parseServerURL('file:///C:/app.js')).toThrow(/Invalid dev server URL/)
  })

  // The same table as DevLoopTest.cpp's launcher check of the app's own parser (nitro-ui-dev's serverURL): each address,
  // and what the app makes of it, or null where it refuses it.
  const ADDRESSES: [string, string | null][] = [
    ['127.0.0.1:8081/', 'http://127.0.0.1:8081'],
    ['localhost:8081', 'http://localhost:8081'],
    ['HTTP://localhost:8081', 'http://localhost:8081'],
    ['https://dev.example:8443/app/', 'https://dev.example:8443/app'],
    ['http://127.0.0.1:8081', 'http://127.0.0.1:8081'],
    [' http://127.0.0.1:8081\t', 'http://127.0.0.1:8081'],
    ['http://[::1]:8081', 'http://[::1]:8081'],
    ['http://127.0.0.1:8081@other.example', null],
    ['http://user@127.0.0.1:8081', null],
    ['http://user:secret@127.0.0.1:8081', null],
    ['http://@127.0.0.1:8081', null],
    ['http://127.0.0.1:8081/?platform=ios', null],
    ['http://127.0.0.1:8081/?x', null],
    ['http://127.0.0.1:8081?', null],
    ['http://127.0.0.1:8081#top', null],
    ['http://127.0.0.1:8081/#', null],
    ['ftp://127.0.0.1:8081', null],
    ['http:///app', null],
    ['http:////127.0.0.1:8081', null],
    ['http:\\\\127.0.0.1:8081', null],
    ['http://127.0.0.1\\app', null],
    ['http:/127.0.0.1:8081', null],
    ['http:127.0.0.1:8081', null],
    ['http://h:008081', null],
    ['http://127.0.0.1:99999', null],
    ['http://127.0.0.1:', null],
    ['http://127.0.\t0.1:8081', null],
    ['http://127.0.0.1:80\t81', null],
    ['http://127.0.0.1:8081/a b', null],
    ['8081', null],
    ['http://127.1:8081', null],
    ['http://0x7f.0.0.1:8081', null],
    ['http://010.0.0.1:8081', null],
    ['http://a<b', null],
    ['http://dev.example', 'http://dev.example'],
    ['http://127.0.0.1:8081/a@b/', 'http://127.0.0.1:8081/a%40b'],
    ['http://[::1]:8081/@x', 'http://[::1]:8081/%40x'],
    ['http://127.0.0.1:8081/a%40b', 'http://127.0.0.1:8081/a%40b'],
  ]

  test('takes the server addresses the app takes, and refuses those it refuses', () => {
    const read = (address: string) => {
      try {
        return parseServerURL(address).href.replace(/\/$/, '')
      } catch (error) {
        return /^Invalid dev server URL /.test(error instanceof Error ? error.message : '') ? null : String(error)
      }
    }
    expect(ADDRESSES.map(([address]) => [address, read(address)])).toEqual(ADDRESSES)
    for (const refused of ['http://127.0.0.1:8081@other.example', 'http://user:secret@127.0.0.1:8081', 'http://127.0.0.1:8081?', 'http://127.0.0.1:8081/#']) {
      expect(() => parseServerURL(refused)).toThrow(/Invalid dev server URL .*no user name, password, query or fragment/)
    }
  })

  test('names a refused address without its user name or password', () => {
    expect(redactServerURL('http://user:secret@127.0.0.1:7000')).toBe('http://***@127.0.0.1:7000')
    expect(redactServerURL('user:secret@127.0.0.1:7000/app')).toBe('***@127.0.0.1:7000/app')
    expect(redactServerURL('https://a@b@127.0.0.1')).toBe('https://***@127.0.0.1')
    // A password with a slash in it: everything up to the last @ goes.
    expect(redactServerURL('http://user:se/cret@127.0.0.1')).toBe('http://***@127.0.0.1')
    // A scheme is one at the start only: a password with :// in it is not taken for one.
    expect(redactServerURL('user:pass://word@127.0.0.1:8081')).toBe('***@127.0.0.1:8081')
    // Nor is a user name before a password that starts with //: only http:// and https:// are schemes, in any case.
    expect(redactServerURL('admin://Kq7zXv9w/x@127.0.0.1:7000')).toBe('***@127.0.0.1:7000')
    expect(redactServerURL('HTTPS://user:secret@127.0.0.1:7000')).toBe('HTTPS://***@127.0.0.1:7000')
    expect(redactServerURL('ftp://user:secret@127.0.0.1:7000')).toBe('***@127.0.0.1:7000')
    // An @ in the password, a leading // and no scheme at all.
    expect(redactServerURL('user:p@ss@host:1')).toBe('***@host:1')
    expect(redactServerURL('//user:pw@host')).toBe('//***@host')
    expect(redactServerURL('user:pw@host:8081')).toBe('***@host:8081')
    // No @: as it is, the host and port that need fixing included.
    expect(redactServerURL('http://127.0.0.1:7000/')).toBe('http://127.0.0.1:7000/')
    expect(redactServerURL('127.0.0.1:8081')).toBe('127.0.0.1:8081')
    // An @ after a plain host and port and a delimiter: those are printed, the rest goes. The "host and port" may be a
    // user name and a password of digits: at most those digits show.
    expect(redactServerURL('http://127.0.0.1:99999/@x')).toBe('http://127.0.0.1:99999/***')
    expect(redactServerURL('http://[::1]:8081/a@b')).toBe('http://[::1]:8081/***')
    expect(redactServerURL('http://admin:1234#Kq7zXv9w@127.0.0.1:7000')).toBe('http://admin:1234#***')
    expect(redactServerURL('http://admin:12?Kq7zXv9w@127.0.0.1:7000')).toBe('http://admin:12?***')
    // The most of a password that shows: five digits and the delimiter, which read as a port and the end of the authority.
    expect(redactServerURL('http://admin:12345#Kq7zXv9w@127.0.0.1:7000')).toBe('http://admin:12345#***')
    // Six digits are no port: the authority holds user info, and all of it goes.
    expect(redactServerURL('http://admin:123456#Kq7zXv9w@127.0.0.1:7000')).toBe('http://***@127.0.0.1:7000')
    expect(() => parseServerURL('http://user:secret@127.0.0.1:8081')).toThrow('"http://***@127.0.0.1:8081"')
    expect(() => parseServerURL('user:secret@127.0.0.1:8081')).toThrow('"***@127.0.0.1:8081"')
    expect(() => parseServerURL('http://127.0.0.1:99999/@x')).toThrow('"http://127.0.0.1:99999/***"')
    expect(() => parseServerURL('http://admin:1234#Kq7zXv9w@127.0.0.1:7000')).toThrow('"http://admin:1234#***"')
    expect(() => parseServerURL('admin://Kq7zXv9w/x@127.0.0.1:7000')).toThrow('"***@127.0.0.1:7000"')
  })

  test('names an accepted address with an @ in its path, stored as %40, as it names the address as typed', () => {
    // `admin:1234` reads as a host and a port, so `/Kq7zXv9w@host:7000` is a path, which run takes and stores with %40.
    // The path may be a password: printed, both forms show the host, the port and the delimiter, and no more.
    const cases: [typed: string, stored: string, shown: string][] = [
      ['http://admin:1234/Kq7zXv9w@host:7000', 'http://admin:1234/Kq7zXv9w%40host:7000', 'http://admin:1234/***'],
      ['admin:1234/Kq7zXv9w@127.0.0.1', 'http://admin:1234/Kq7zXv9w%40127.0.0.1', 'http://admin:1234/***'],
      ['http://127.0.0.1:8081/a@b/', 'http://127.0.0.1:8081/a%40b', 'http://127.0.0.1:8081/***'],
      ['http://[::1]:8081/@x', 'http://[::1]:8081/%40x', 'http://[::1]:8081/***'],
      ['http://127.0.0.1:8081/a%40b', 'http://127.0.0.1:8081/a%40b', 'http://127.0.0.1:8081/***'],
    ]
    expect(cases.map(([typed]) => [typed, normalizedServerURL(typed), redactServerURL(normalizedServerURL(typed))])).toEqual(cases)
    expect(cases.map(([typed]) => redactServerURL(typed))).toEqual(['http://admin:1234/***', 'admin:1234/***', 'http://127.0.0.1:8081/***', 'http://[::1]:8081/***', 'http://127.0.0.1:8081/***'])
    // A %40 counts as an @ wherever it is, the user info included.
    expect(redactServerURL('http://user:secret%40127.0.0.1:7000')).toBe('http://***%40127.0.0.1:7000')
    // No @ or %40: as it is.
    expect(redactServerURL('http://127.0.0.1:8081/a%41b')).toBe('http://127.0.0.1:8081/a%41b')
  })

  test('prints no more than six characters in a row of a password, in thousands of addresses', () => {
    // A fixed seed: the same addresses each run. Passwords of letters, digits and the characters that end or split an
    // authority; each address is redacted, and parsed (refused for its user info, or taken with the password in its path,
    // as the address printed redacted again). Six is the most that
    // may show: a password of five digits and a / ? or # after them reads as a port and the end of the authority
    // (`http://admin:12345#***`). The first addresses are that case and its neighbours; a draw seldom makes them.
    let seed = 0x5eed1234
    const next = (below: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0
      return (seed >>> 8) % below
    }
    const pick = (from: string, length: number) => Array.from({ length }, () => from[next(from.length)]).join('')
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
    const passwordCharacters = `${letters}0123456789/?#@:`
    const schemes = ['http://', 'https://', '//', '']
    const hosts = ['127.0.0.1', 'localhost', 'dev.example', '[::1]']
    let checked = 0
    const edges = ['12345#Kq7zXv9w', '12345?Kq7z', '12345/Kq7z', '123456#Kq7z', '1#', '99999#a@b#c?d/e']
    // A password that starts with // after a user name and no scheme reads as `word://host`: fixed too, with no scheme.
    const afterSlashes = ['//Kq7zXv9w/x', '//Kq7zXv9w?x', '//Kq7zXv9w#x', '//abc.de:80/Kq7zXv9w']
    for (let index = 0; index < 4000; index++) {
      const slashes = afterSlashes[index - edges.length]
      const password = edges[index] ?? slashes ?? pick(passwordCharacters, 1 + next(16))
      const scheme = schemes[next(schemes.length)]
      const address = `${slashes === undefined ? scheme : ''}${pick(letters, 1 + next(8))}:${password}@${hosts[next(hosts.length)]}:${1 + next(65535)}`
      const messages = [redactServerURL(address)]
      try {
        // A password of digits and a / reads as a port and a path, which run takes (with its @ as %40): every message
        // prints the address it took through redactServerURL.
        messages.push(redactServerURL(normalizedServerURL(address)))
      } catch (error) {
        messages.push(error instanceof Error ? error.message : String(error))
      }
      for (let start = 0; start + 7 <= password.length; start++) {
        const run = password.slice(start, start + 7)
        for (const message of messages) {
          if (message.includes(run)) throw new Error(`${JSON.stringify(address)} printed ${JSON.stringify(run)} of its password: ${message}`)
        }
      }
      checked++
    }
    expect(checked).toBe(4000)
  })

  test('start and run print no part of a password in NITRO_DEV_SERVER_URL or --server', async () => {
    // Each address run refuses, with the user info it may hold and the address it must print instead. Passwords are
    // made of characters the CLI's own messages do not have in a row, so that a piece of one in the output is a leak.
    const addresses: { address: string; shown: string; password?: string; taken?: true }[] = [
      { address: 'http://someone:Kq7zXv9wQm3t@127.0.0.1:7000', shown: 'http://***@127.0.0.1:7000', password: 'Kq7zXv9wQm3t' },
      { address: 'someone:Kq7://Zx9w@127.0.0.1:8081', shown: '"***@127.0.0.1:8081"', password: 'Kq7://Zx9w' },
      { address: 'someone:Kq7@Zx9w@127.0.0.1:1', shown: '"***@127.0.0.1:1"', password: 'Kq7@Zx9w' },
      { address: '//someone:Wv4mPz8q@127.0.0.1:7000', shown: '"//***@127.0.0.1:7000"', password: 'Wv4mPz8q' },
      { address: 'someone:Jt5rXn2k@127.0.0.1:8081', shown: '"***@127.0.0.1:8081"', password: 'Jt5rXn2k' },
      { address: 'http://127.0.0.1:99999/@x', shown: '"http://127.0.0.1:99999/***"' },
      // A password of digits that ends at # or ?: its digits are all that may show.
      { address: 'http://admin:1234#Hv6qTz3m@127.0.0.1:7000', shown: '"http://admin:1234#***"', password: 'Hv6qTz3m' },
      { address: 'http://admin:12?Rc8wLy5p@127.0.0.1:7000', shown: '"http://admin:12?***"', password: 'Rc8wLy5p' },
      // A password that starts with // after a user name and no scheme: the user name is no scheme.
      { address: 'admin://Gd2nYb7s/x@127.0.0.1:7000', shown: '"***@127.0.0.1:7000"', password: 'Gd2nYb7s' },
      // Taken: `127.0.0.1:1` is the host and port, and the rest a path (stored with %40) that may be a password. run names
      // it when nothing answers there; start, which takes only its port, does not name it.
      { address: 'http://127.0.0.1:1/Pw7kXr4nYc@127.0.0.1:7000', shown: 'Dev server is not running at http://127.0.0.1:1/***.', password: 'Pw7kXr4nYc', taken: true },
    ]
    // A folder with no app: both commands end on their own early, start after its warning (it finds no NitroUI
    // packages to serve), run on the address before it looks for a build. No server or app is started.
    const root = await mkdtemp(join(tmpdir(), 'nitro-ui-windows-redact-'))
    const cli = join(import.meta.dir, '..', 'src', 'cli.ts')
    const runCli = async (args: string[], envURL: string | undefined) => {
      const env: Record<string, string | undefined> = { ...process.env, NITRO_DEV_SERVER_URL: envURL }
      const child = Bun.spawn([process.execPath, cli, ...args, '--root', root], { env: env, stdout: 'pipe', stderr: 'pipe', stdin: 'ignore' })
      const timer = setTimeout(() => child.kill(), 60_000)
      try {
        const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
        await child.exited
        return `${stdout}\n${stderr}`
      } finally {
        clearTimeout(timer)
        child.kill()
      }
    }
    try {
      const runs = await Promise.all(
        addresses.flatMap(({ address, shown, password, taken }) =>
          (
            [
              ['start', ['start'], address],
              ['run', ['run', '--skip-build'], address],
              ['run --server', ['run', '--skip-build', '--server', address], undefined],
            ] as const
          ).map(async ([command, args, envURL]) => ({
            command: `${command} ${address}`,
            output: await runCli([...args], envURL),
            shown: taken === true && command === 'start' ? undefined : shown,
            password,
          })),
        ),
      )
      for (const { command, output, shown, password } of runs) {
        // Each one did name the address, without its user info.
        if (shown !== undefined) expect({ command, named: output.includes(shown) }).toEqual({ command, named: true })
        if (password === undefined) continue
        // No piece of the password longer than two characters (one with a letter or digit in it: "://" is in every
        // address the CLI prints).
        for (let start = 0; start + 3 <= password.length; start++) {
          const piece = password.slice(start, start + 3)
          if (!/[A-Za-z0-9]/.test(piece)) continue
          expect({ command, piece, leaked: output.includes(piece) }).toEqual({ command, piece, leaked: false })
        }
        expect({ command, user: output.includes('someone') }).toEqual({ command, user: false })
      }
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }, 180_000)

  test("joins a script's path under the server's own path, as the app does", () => {
    expect(serverFileURL('http://127.0.0.1:8081', 'client.js').href).toBe('http://127.0.0.1:8081/client.js')
    expect(serverFileURL('http://127.0.0.1:8081/', 'client.js').href).toBe('http://127.0.0.1:8081/client.js')
    expect(serverFileURL('https://dev.example:8443/app/', 'client.js').href).toBe('https://dev.example:8443/app/client.js')
    expect(serverFileURL('https://dev.example:8443/app', '/client.js').href).toBe('https://dev.example:8443/app/client.js')
    expect(serverFileURL('http://[::1]:8081', 'client.js').href).toBe('http://[::1]:8081/client.js')
  })

  test('normalises an address without a scheme once: the probe, the start check and the app get http://host:port', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nitro-run-'))
    const warn = spyOn(console, 'warn').mockImplementation(() => {})
    try {
      for (const host of ['127.0.0.1', 'localhost']) {
        const server = Bun.serve({ hostname: host, port: 0, fetch: () => new Response('') })
        const written = `${host}:${server.port}`
        const url = `http://${host}:${server.port}`
        const seen: string[] = []
        const starting = (answer: boolean) => async (_root: string, _platform: string, checked: string) => {
          seen.push(checked)
          return answer
        }
        try {
          // Up: the marker check (this app's start or not) with the normalised address, and that address for the app.
          await expect(checkDevServer(root, written, starting(true))).resolves.toBe(url)
          expect(seen).toEqual([url])
          // The real marker check: no marker in this root, so not this app's start, which warns with the address.
          warn.mockClear()
          await expect(checkDevServer(root, written)).resolves.toBe(url)
          expect(warn).toHaveBeenCalledTimes(1)
          expect(String(warn.mock.calls[0]?.[0])).toContain(`The dev server at ${url} wasn't started by`)
        } finally {
          server.stop(true)
        }
        // Down: the start check gets the same address, and the message is run's own, not a TypeError from `new URL`.
        seen.length = 0
        await expect(checkDevServer(root, written, starting(true))).rejects.toThrow(`The dev server at ${url} is still starting.`)
        await expect(checkDevServer(root, written, starting(false))).rejects.toThrow(/^Dev server is not running at /)
        await expect(checkDevServer(root, written)).rejects.toThrow(/^Dev server is not running at /)
        expect(seen).toEqual([url, url])
      }
    } finally {
      warn.mockRestore()
      await rm(root, { recursive: true, force: true })
    }
  })

  test('probes a server with a path prefix under that prefix', async () => {
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (request) => new Response('', { status: new URL(request.url).pathname === '/app/client.js' ? 200 : 404 }),
    })
    try {
      await expect(assertDevServerReachable(`http://127.0.0.1:${server.port}/app/`)).resolves.toBeUndefined()
      await expect(assertDevServerReachable(`http://127.0.0.1:${server.port}`)).rejects.toThrow(/Dev server is not running/)
    } finally {
      server.stop(true)
    }
  })

  test('passes the server to a Debug app, nothing to a Release one', () => {
    expect(launchArguments({ release: false, serverURL: 'http://127.0.0.1:8081', appArgs: ['--x'] })).toEqual([
      '-NitroUIDevServerURL',
      'http://127.0.0.1:8081',
      '--x',
    ])
    expect(launchArguments({ release: false, noDevServer: true, serverURL: 'http://127.0.0.1:8081', appArgs: [] })).toEqual(['-NitroUINoDevServer', 'YES'])
    expect(launchArguments({ release: true, serverURL: 'http://127.0.0.1:8081', appArgs: ['--x'] })).toEqual(['--x'])
  })
})
