// Copied from nitro-ui v0.6.1 (unchanged since v0.5.0), apps/example/__tests__/websocket.harness.ts (MIT, Copyright (c)
// 2026 Margelo), and run by the Windows self-test through ./harness. Changes for Windows are marked "Windows:". See
// THIRD_PARTY_LICENSES.md.

// Ported from react-native-nitro-fetch's example/__tests__/nitrowebsockets.harness.ts at 28a1efd
// (https://github.com/margelo/react-native-nitro-fetch). MIT License, Copyright (c) 2025 Szymon Kapala.
// See THIRD_PARTY_LICENSES.md.
//
// nitro-networking's WebSocket reports events through listeners and does not expose
// readyState, close codes, subprotocols or handshake headers, so these tests check the events
// themselves. Upstream's echo tests use wss://echo.websocket.org; these use the local test server.
// Left out: subprotocols, handshake headers, redirects, fragmented and burst messages,
// a paused server, garbage collection, and reconnecting a socket.
import { afterAll, beforeAll, describe, expect, it } from './harness'
import { WebSocket } from 'nitro-networking'
import { WS_BASE } from './testServer'

const TIMEOUT_MS = 10_000
// Windows: a function, because the test server's port is known only once the self-test starts it.
const echoUrl = () => `${WS_BASE}/ws/echo`

function withTimeout<T>(promise: Promise<T>, ms = TIMEOUT_MS, label = 'operation'): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout: ${label} did not complete in ${ms}ms`)), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

/** Opens a socket and resolves once it is connected. */
function openWebSocket(url = echoUrl()): Promise<WebSocket> {
  return withTimeout(new Promise<WebSocket>((resolve, reject) => {
    const socket = new WebSocket(url)
    const subscriptions = [
      socket.addOnOpenedListener(() => {
        subscriptions.forEach((subscription) => subscription.remove())
        resolve(socket)
      }),
      socket.addOnErrorListener((error) => reject(new Error(`Connection error: ${error.message}`))),
    ]
  }), TIMEOUT_MS, `connecting to ${url}`)
}

function nextMessage(socket: WebSocket): Promise<string | ArrayBuffer> {
  return withTimeout(new Promise<string | ArrayBuffer>((resolve, reject) => {
    const subscriptions = [
      socket.addOnMessageReceivedListener((data) => {
        subscriptions.forEach((subscription) => subscription.remove())
        resolve(data)
      }),
      socket.addOnErrorListener((error) => reject(new Error(`Unexpected error: ${error.message}`))),
    ]
  }), TIMEOUT_MS, 'waiting for a message')
}

function closeAndWait(socket: WebSocket): Promise<void> {
  return withTimeout(new Promise<void>((resolve) => {
    socket.addOnClosedListener(resolve)
    socket.close()
  }), TIMEOUT_MS, 'closing')
}

describe('WebSocket - Connection', () => {
  it('connects and fires the opened listener', async () => {
    let openFired = false
    const socket = await withTimeout(new Promise<WebSocket>((resolve, reject) => {
      const created = new WebSocket(echoUrl())
      created.addOnOpenedListener(() => {
        openFired = true
        resolve(created)
      })
      created.addOnErrorListener((error) => reject(error))
    }))
    expect(openFired).toBe(true)
    await closeAndWait(socket)
  })
})

describe('WebSocket - Text Messages', () => {
  let socket: WebSocket

  beforeAll(async () => {
    socket = await openWebSocket()
  })

  afterAll(async () => {
    await closeAndWait(socket)
  })

  it('echoes back a sent text message', async () => {
    const message = nextMessage(socket)
    await socket.send('hello nitro')
    expect(await message).toBe('hello nitro')
  })

  it('echoes back a JSON string with correct content', async () => {
    const payload = JSON.stringify({ type: 'ping', seq: 1 })
    const message = nextMessage(socket)
    await socket.send(payload)
    const data = await message
    expect(data).toBe(payload)
    expect(typeof data === 'string' ? JSON.parse(data) : undefined).toEqual({ type: 'ping', seq: 1 })
  })

  it('echoes back a long text message (1 KB)', async () => {
    const message = nextMessage(socket)
    await socket.send('A'.repeat(1024))
    const data = await message
    expect(typeof data).toBe('string')
    expect(data).toHaveLength(1024)
  })

  it('echoes multiple sequential messages in order', async () => {
    const messages = ['alpha', 'beta', 'gamma', 'delta']
    const received: (string | ArrayBuffer)[] = []
    for (const text of messages) {
      const message = nextMessage(socket)
      await socket.send(text)
      received.push(await message)
    }
    expect(received).toEqual(messages)
  })
})

describe('WebSocket - Binary Messages', () => {
  let socket: WebSocket

  beforeAll(async () => {
    socket = await openWebSocket()
  })

  afterAll(async () => {
    await closeAndWait(socket)
  })

  it('echoes back an ArrayBuffer as a binary frame', async () => {
    const buffer = new Uint8Array([10, 20, 30, 40, 50, 60, 70, 80]).buffer
    const message = nextMessage(socket)
    await socket.send(buffer)
    const data = await message
    expect(data).toBeInstanceOf(ArrayBuffer)
    expect(data instanceof ArrayBuffer ? Array.from(new Uint8Array(data)) : data).toEqual([10, 20, 30, 40, 50, 60, 70, 80])
  })

  it('echoes back a single-byte ArrayBuffer', async () => {
    const message = nextMessage(socket)
    await socket.send(new Uint8Array([255]).buffer)
    const data = await message
    expect(data instanceof ArrayBuffer ? Array.from(new Uint8Array(data)) : data).toEqual([255])
  })
})

describe('WebSocket - Close', () => {
  it('close() fires the closed listener', async () => {
    const socket = await openWebSocket()
    await closeAndWait(socket)
  })

  it('closed listener fires exactly once', async () => {
    const socket = await openWebSocket()
    let count = 0
    await withTimeout(new Promise<void>((resolve) => {
      socket.addOnClosedListener(() => {
        count++
        resolve()
      })
      socket.close()
    }))
    // Leave time for a second, wrong event to arrive.
    await new Promise<void>((resolve) => setTimeout(resolve, 200))
    expect(count).toBe(1)
  })

  it('send() after close() rejects', async () => {
    const socket = await openWebSocket()
    await closeAndWait(socket)
    let rejected = false
    await socket.send('late').catch(() => {
      rejected = true
    })
    expect(rejected).toBe(true)
  })
})

describe('WebSocket - Server-initiated close', () => {
  it('server close(1011, reason) fires the closed listener and no message', async () => {
    const messages: (string | ArrayBuffer)[] = []
    await withTimeout(new Promise<void>((resolve, reject) => {
      const socket = new WebSocket(`${WS_BASE}/ws/close?code=1011&reason=server%20shutdown&delay=200`)
      socket.addOnMessageReceivedListener((data) => messages.push(data))
      socket.addOnErrorListener((error) => reject(new Error(`Unexpected error: ${error.message}`)))
      socket.addOnClosedListener(resolve)
    }), 5_000, 'server-initiated close')
    expect(messages).toEqual([])
  })

  it('server drops the connection without a close frame → closed listener fires', async () => {
    await withTimeout(new Promise<void>((resolve) => {
      const socket = new WebSocket(`${WS_BASE}/ws/kill?delay=200`)
      socket.addOnClosedListener(resolve)
    }), 10_000, 'abrupt server drop')
  })
})

describe('WebSocket - Error Handling', () => {
  it('fires the error or closed listener for an unreachable host', async () => {
    let settled = false
    await withTimeout(new Promise<void>((resolve) => {
      const socket = new WebSocket('wss://invalid.nitro.test.nonexistent')
      socket.addOnErrorListener(() => {
        settled = true
        resolve()
      })
      socket.addOnClosedListener(() => {
        settled = true
        resolve()
      })
    }), 15_000, 'error for invalid host')
    expect(settled).toBe(true)
  }, 20_000)

  it('accepts a bracketed IPv6 host', async () => {
    const message = await withTimeout(new Promise<string>((resolve) => {
      const socket = new WebSocket('ws://[::1]:1/')
      socket.addOnErrorListener((error) => resolve(error.message))
    }), 15_000, 'error for IPv6 loopback')
    expect(message).not.toMatch(/Invalid WebSocket URL|not supported/)
  })
})
