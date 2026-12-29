import { describe, expect, test } from 'bun:test'
import { assertPortAvailable, requestedPort } from '../src/devServerPort'

describe('requestedPort', () => {
  const parse = (url: string) => new URL(url)

  test('uses --port, else the port of NITRO_DEV_SERVER_URL, else 8081', () => {
    const warnings: string[] = []
    const warn = (message: string) => warnings.push(message)
    expect(requestedPort(9000, 'http://127.0.0.1:7000', parse, warn)).toBe(9000)
    expect(requestedPort(9000, 'not a url', parse, warn)).toBe(9000)
    expect(requestedPort(undefined, 'http://127.0.0.1:7000', parse, warn)).toBe(7000)
    expect(requestedPort(undefined, undefined, parse, warn)).toBe(8081)
    // `NITRO_DEV_SERVER_URL=` in .env.
    expect(requestedPort(undefined, '', parse, warn)).toBe(8081)
    expect(warnings).toEqual([])
  })

  test('warns that it serves on 8081 when run refuses NITRO_DEV_SERVER_URL', () => {
    const warnings: string[] = []
    const refuse = () => {
      throw new Error('Invalid dev server URL "not a url".')
    }
    expect(requestedPort(undefined, 'not a url', refuse, (message) => warnings.push(message))).toBe(8081)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('`run` refuses NITRO_DEV_SERVER_URL: Invalid dev server URL "not a url".')
    expect(warnings[0]).toContain('port 8081')
  })

  test("warns that run looks elsewhere when NITRO_DEV_SERVER_URL has no port or its scheme's own", () => {
    const warnings: string[] = []
    for (const url of ['http://127.0.0.1', 'http://user:secret@127.0.0.1:80/', 'https://dev.example:443']) {
      expect(requestedPort(undefined, url, parse, (message) => warnings.push(message))).toBe(8081)
    }
    expect(warnings).toHaveLength(3)
    expect(warnings[1]).toContain('`run` looks for it at http://127.0.0.1;')
    expect(warnings[1]).not.toContain('secret')
    expect(warnings[2]).toContain('https://dev.example')
  })
})

test('requestedPort warns that start serves http when NITRO_DEV_SERVER_URL is https', () => {
  const warnings: string[] = []
  expect(requestedPort(undefined, 'https://localhost:7000', (url) => new URL(url), (message) => warnings.push(message))).toBe(7000)
  expect(warnings).toHaveLength(1)
  expect(warnings[0]).toContain('NITRO_DEV_SERVER_URL is https://localhost:7000, but `start` serves plain http on port 7000')
})

describe('assertPortAvailable', () => {
  const stopped = { stop() {} }

  test('refuses a port another server holds on 127.0.0.1 or on ::1, where localhost may go first', async () => {
    for (const hostname of ['127.0.0.1', '::1']) {
      const other = Bun.listen({ hostname: hostname, port: 0, socket: { data() {} } })
      try {
        await expect(assertPortAvailable(other.port, { hosts: ['127.0.0.1'] })).rejects.toThrow(`Port ${other.port} is already in use`)
      } finally {
        other.stop(true)
      }
    }
    const free = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
    const port = free.port
    free.stop(true)
    await expect(assertPortAvailable(port, { hosts: ['127.0.0.1'] })).resolves.toBeUndefined()
  })

  test('refuses a port held on ::1 when Bun says only "Failed to listen", and allows it on a computer without IPv6', async () => {
    // ::1 there, the port held on it: the message names no cause.
    const held = (hostname: string, port: number) => {
      if (hostname === '::1' && port === 9000) throw new Error('Failed to listen at ::1')
      return stopped
    }
    await expect(assertPortAvailable(9000, { hosts: ['127.0.0.1'], listen: held })).rejects.toThrow('Port 9000 is already in use')
    // No ::1 at all: every port fails there the same way.
    const noIPv6 = (hostname: string) => {
      if (hostname === '::1') throw new Error('Failed to listen at ::1')
      return stopped
    }
    await expect(assertPortAvailable(9000, { hosts: ['127.0.0.1'], listen: noIPv6 })).resolves.toBeUndefined()
    // On 127.0.0.1, "Failed to listen" is the held port too.
    const heldOnV4 = (hostname: string) => {
      if (hostname === '127.0.0.1') throw new Error('Failed to listen at 127.0.0.1')
      return stopped
    }
    await expect(assertPortAvailable(9000, { hosts: ['127.0.0.1'], listen: heldOnV4 })).rejects.toThrow('Port 9000 is already in use')
  })

  test("doesn't call a port in use when Bun gives another cause", async () => {
    const failing = (code: string) => (hostname: string) => {
      throw Object.assign(new Error(`Failed to listen at ${hostname}`), { code: code })
    }
    await expect(assertPortAvailable(81, { hosts: ['127.0.0.1'], listen: failing('EACCES') })).rejects.toThrow('No permission to listen on port 81. Pass `--port <port>` with a port from 1024 up.')
    await expect(assertPortAvailable(9000, { hosts: ['127.0.0.1'], listen: failing('EACCES'), deniedMessage: 'Taken' })).rejects.toThrow('Taken')
    await expect(assertPortAvailable(9000, { hosts: ['127.0.0.1'], listen: failing('EADDRNOTAVAIL') })).rejects.toThrow('Failed to listen at 127.0.0.1')
    await expect(assertPortAvailable(9000, { hosts: ['127.0.0.1'], listen: failing('EADDRINUSE') })).rejects.toThrow('Port 9000 is already in use')
  })
})
