// Checks of what the Windows networking adds to upstream's tests: no Windows credentials sent to a server, a TLS floor,
// a WebSocket message limit, request headers WinHTTP owns, refused URLs and file paths, and fetch requests released
// once JS drops them. The native self-test (windows/native/SelfTest.cpp) runs them after the ported suite and records
// each result line; test-server/server.ts serves the endpoints, on loopback only.
import { Networking, WebSocket } from 'nitro-networking'
import { probeState } from '../probeState'
import { BASE, configureTestServer, RAW_HEADERS_BASE, WS_BASE } from './testServer'

type Check = {
  name: string
  /** Resolves with what was seen if the check passed; throws with what was seen if not. */
  run: () => Promise<string>
}

const oneLine = (text: string) => text.replace(/[\t\r\n]+/g, ' ')
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const sleep = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds))
const port = () => new URL(BASE).port

type FetchInit = NonNullable<Parameters<typeof fetch>[1]>
type FetchResponse = Awaited<ReturnType<typeof fetch>>

/** `fetch`, aborted after `milliseconds`: a request the server never answers fails the check instead of hanging it. */
async function fetchWithin(url: string, milliseconds: number, init?: FetchInit): Promise<FetchResponse> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), milliseconds)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

async function serverState<T>(path: string): Promise<T> {
  const response = await fetchWithin(`${BASE}${path}`, 5000)
  return (await response.json()) as T
}

async function rejectionMessage(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error) {
    return messageOf(error)
  }
  return 'resolved'
}

/** Sockets a check still waits on: kept from the garbage collector, which would close them. */
const openSockets = new Set<WebSocket>()

/** Opens `url` and settles with what happened first: `opened`, `error <message>`, or a timeout. */
function socketOutcome(url: string, milliseconds: number): Promise<string> {
  return new Promise((resolve) => {
    const socket = new WebSocket(url)
    openSockets.add(socket)
    const settle = (outcome: string) => {
      openSockets.delete(socket)
      socket.close()
      resolve(outcome)
    }
    const timer = setTimeout(() => settle(`nothing after ${milliseconds} ms`), milliseconds)
    socket.addOnOpenedListener(() => {
      clearTimeout(timer)
      settle('opened')
    })
    socket.addOnErrorListener((error) => {
      clearTimeout(timer)
      settle(`error ${error.message}`)
    })
  })
}

type TlsEndpoint = { port: number; handshakes: number; protocolErrors: number; otherErrors: string[] }
type TlsState = { tls10: TlsEndpoint; tls12: TlsEndpoint }

const checks: Check[] = [
  {
    name: 'a server asking for Windows credentials (NTLM) gets none, and its 401 reaches JS',
    run: async () => {
      // localhost has no dot: WinHTTP's default policy counts it as an intranet host and would log on to it.
      const id = `autologon-${Date.now()}`
      const response = await fetchWithin(`http://localhost:${port()}/ntlm?id=${id}`, 15000)
      const state = await serverState<{ requests: number; carried: boolean } | null>(`/ntlm/state?id=${id}`)
      const detail = `status ${response.status}; the server saw ${state?.requests ?? 0} request(s), ${state?.carried ? 'one with' : 'none with'} Windows credentials`
      if (response.status !== 401 || state === null || state.carried || state.requests !== 1) throw new Error(detail)
      return detail
    },
  },
  {
    name: 'TLS 1.0 is refused in the handshake, and TLS 1.2 or 1.3 gets to refuse an untrusted certificate',
    run: async () => {
      const before = await serverState<TlsState>('/tls')
      const old = await rejectionMessage(fetchWithin(`https://127.0.0.1:${before.tls10.port}/`, 15000))
      const current = await rejectionMessage(fetchWithin(`https://127.0.0.1:${before.tls12.port}/`, 15000))
      const after = await serverState<TlsState>('/tls')
      const seen = (name: keyof TlsState) => {
        const handshakes = after[name].handshakes - before[name].handshakes
        const protocolErrors = after[name].protocolErrors - before[name].protocolErrors
        const otherErrors = after[name].otherErrors.slice(before[name].otherErrors.length)
        return { handshakes, protocolErrors, otherErrors, text: `${handshakes} handshake(s), ${protocolErrors} version refusal(s), other: ${otherErrors.join(' ') || 'none'}` }
      }
      const tls10 = seen('tls10')
      const tls12 = seen('tls12')
      const detail = `TLS 1.0 endpoint: "${old}", server: ${tls10.text}; TLS 1.2/1.3 endpoint: "${current}", server: ${tls12.text}`
      // 12175 is ERROR_WINHTTP_SECURE_FAILURE: the handshake got as far as the certificate, which no one trusts.
      const passed = old.includes('SSL error') && current.includes('WinHTTP error 12175') && tls10.handshakes === 0 && tls10.protocolErrors > 0 &&
        tls12.protocolErrors === 0
      if (!passed) throw new Error(detail)
      return detail
    },
  },
  {
    name: 'a WebSocket message over 16 MiB closes the socket with 1009 and an error',
    run: () =>
      new Promise((resolve, reject) => {
        const id = `big-${Date.now()}`
        const socket = new WebSocket(`${WS_BASE}/ws/big?size=${17 * 1024 * 1024}&id=${id}`)
        openSockets.add(socket)
        let error = ''
        let messages = 0
        const timer = setTimeout(() => {
          openSockets.delete(socket)
          socket.close()
          reject(new Error(`not closed after 30 s; error "${error}", ${messages} message(s)`))
        }, 30000)
        socket.addOnMessageReceivedListener(() => {
          messages++
        })
        socket.addOnErrorListener((failure) => {
          error = failure.message
        })
        socket.addOnClosedListener(() => {
          clearTimeout(timer)
          openSockets.delete(socket)
          void (async () => {
            let code: number | null = null
            for (let attempt = 0; attempt < 50 && code === null; attempt++) {
              code = (await serverState<{ code: number | null }>(`/closed?id=${id}`)).code
              if (code === null) await sleep(100)
            }
            const detail = `error "${error}", ${messages} message(s), the server got close code ${code}`
            if (code === 1009 && error.includes('16 MiB') && messages === 0) resolve(detail)
            else reject(new Error(detail))
          })()
        })
      }),
  },
  {
    name: 'a WebSocket handshake answered with a redirect fails with its status',
    run: async () => {
      const outcome = await socketOutcome(`${WS_BASE}/ws-redirect`, 15000)
      if (!outcome.startsWith('error') || !outcome.includes('302')) throw new Error(outcome)
      return outcome
    },
  },
  {
    name: 'Content-Length, Transfer-Encoding and Host from JS are left to WinHTTP',
    run: async () => {
      const response = await fetchWithin(`${BASE}/anything`, 10000, {
        method: 'POST',
        body: 'abc',
        headers: { 'Content-Length': '999', 'Transfer-Encoding': 'chunked', Host: 'example.invalid', 'X-Kept': 'yes' },
      })
      const echo = (await response.json()) as { dataLength: number; headers: Record<string, string> }
      const detail = `status ${response.status}; the server got ${echo.dataLength} byte(s), Host ${echo.headers.Host}, Transfer-Encoding ${echo.headers['Transfer-Encoding'] ?? 'none'}, X-Kept ${echo.headers['X-Kept']}`
      const passed = response.status === 200 && echo.dataLength === 3 && echo.headers.Host === `127.0.0.1:${port()}` &&
        echo.headers['Transfer-Encoding'] === undefined && echo.headers['X-Kept'] === 'yes'
      if (!passed) throw new Error(detail)
      return detail
    },
  },
  {
    name: 'FormData files on UNC or device paths or naming a device are refused, and one on a local drive is sent',
    run: async () => {
      const upload = async (uri: string) => {
        const form = { getParts: () => [{ fieldName: 'file', uri: uri, name: 'probe.txt', type: 'text/plain' }] }
        try {
          const response = await fetchWithin(`${BASE}/post`, 10000, { method: 'POST', body: form as never })
          const echo = (await response.json()) as { dataLength: number }
          return `sent ${echo.dataLength} byte(s)`
        } catch (error) {
          return messageOf(error)
        }
      }
      // C:\NUL is a drive path that names a device: it opens, but is not a file on the disk.
      const refused = ['\\\\.\\NUL', '\\\\?\\C:\\Windows\\win.ini', 'file://./NUL', 'C:\\NUL']
      const outcomes = await Promise.all(refused.map(upload))
      const local = await upload('C:\\Windows\\win.ini')
      const detail = [...refused.map((uri, index) => `${uri}: ${outcomes[index]}`), `C:\\Windows\\win.ini: ${local}`].join('; ')
      if (!outcomes.every((outcome) => outcome.includes('local drive')) || !local.startsWith('sent')) throw new Error(detail)
      return detail
    },
  },
  {
    name: 'handleCookies: false neither sends nor stores cookies',
    run: async () => {
      const cookieHeader = async (handleCookies: boolean) => {
        const response = await Networking.fetch(`${BASE}/headers`, { handleCookies: handleCookies })
        const echo = JSON.parse(await response.text()) as { headers: Record<string, string> }
        return echo.headers.Cookie ?? 'none'
      }
      await fetchWithin(`${BASE}/cookies/set?nitro_stored=yes`, 5000)
      await Networking.fetch(`${BASE}/cookies/set?nitro_ignored=yes`, { handleCookies: false })
      const sent = await cookieHeader(true)
      const withheld = await cookieHeader(false)
      await fetchWithin(`${BASE}/cookies/set?nitro_stored=&nitro_ignored=`, 5000)
      const detail = `with cookies: ${sent}; with handleCookies false: ${withheld}`
      if (!sent.includes('nitro_stored=yes') || sent.includes('nitro_ignored') || withheld !== 'none') throw new Error(detail)
      return detail
    },
  },
  {
    name: 'a header WinHTTP refuses fails the request, and a non-ASCII value goes out as UTF-8',
    run: async () => {
      const headerOutcome = async (name: string, value: string) => {
        try {
          const response = await fetchWithin(`${BASE}/headers`, 5000, { headers: { [name]: value, 'X-Kept': 'yes' } })
          const echo = JSON.parse(await response.text()) as { headers: Record<string, string> }
          const received = echo.headers[name]
          return `sent; the server got ${received === undefined ? 'no such header' : JSON.stringify(received.length > 20 ? `${received.length} characters` : received)}, X-Kept ${echo.headers['X-Kept'] ?? 'missing'}`
        } catch (error) {
          return messageOf(error)
        }
      }
      // WinHTTP refuses a value this long (ERROR_INVALID_PARAMETER); JS's Headers accepts it.
      const long = await headerOutcome('X-Long', 'a'.repeat(70000))
      // WinHTTP encodes header values in the process's code page, UTF-8 in Nitro UI apps (their manifest sets it), as
      // Cronet does. The server reads header bytes as Latin-1: the two UTF-8 bytes of the e-acute arrive as two characters.
      const accented = await headerOutcome('X-Accented', 'caf\u00e9')
      const detail = `X-Long (70000 characters): ${long}; X-Accented: ${accented}`
      if (!long.includes('Could not send the HTTP header "x-long"') || !accented.includes('"caf\u00c3\u00a9", X-Kept yes')) throw new Error(detail)
      return detail
    },
  },
  {
    name: 'a header name that is not an HTTP token (a space, a tab) fails the request instead of reaching the wire',
    run: async () => {
      const { port: wirePort } = await serverState<{ port: number }>('/wire')
      const outcome = async (name: string) => {
        const before = (await serverState<{ heads: string[] }>('/wire')).heads.length
        try {
          // Networking.fetch directly: fetch()'s Headers already refuses these names in JS.
          await Networking.fetch(`http://127.0.0.1:${wirePort}/token`, { headers: { [name]: 'x' } })
        } catch (error) {
          return messageOf(error)
        }
        const heads = (await serverState<{ heads: string[] }>('/wire')).heads.slice(before)
        const lines = heads.flatMap((head) => head.split('\r\n').filter((line) => /^(host|content-length|x)\b/i.test(line)))
        return `sent; on the wire: ${JSON.stringify(lines)}`
      }
      const names = ['Host ', 'Content-Length\t', 'X Bad']
      const outcomes = await Promise.all(names.map(outcome))
      const detail = names.map((name, index) => `${JSON.stringify(name)}: ${outcomes[index]}`).join('; ')
      if (!outcomes.every((text) => text.includes('Invalid HTTP header'))) throw new Error(detail)
      return detail
    },
  },
  {
    name: 'close() while a send is blocked by a peer that stopped reading settles every pending send',
    run: async () => {
      const { port: stallPort } = await serverState<{ port: number }>('/stall')
      const socket = new WebSocket(`ws://127.0.0.1:${stallPort}/`)
      openSockets.add(socket)
      try {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('not opened after 10 s')), 10000)
          socket.addOnOpenedListener(() => {
            clearTimeout(timer)
            resolve()
          })
          socket.addOnErrorListener((error) => {
            clearTimeout(timer)
            reject(error)
          })
        })
        const count = 64
        const chunk = new ArrayBuffer(1024 * 1024)
        let settled = 0
        let resolved = 0
        const sends = Array.from({ length: count }, () =>
          socket.send(chunk).then(
            () => {
              resolved++
              settled++
            },
            () => {
              settled++
            },
          ),
        )
        // Long enough for the socket buffers to fill and the sender to block.
        await sleep(2000)
        const pendingAtClose = count - settled
        const closedAt = Date.now()
        socket.close()
        const finished = await Promise.race([Promise.all(sends).then(() => true), sleep(10000).then(() => false)])
        const elapsed = Date.now() - closedAt
        const detail = `${resolved} of ${count} 1 MiB sends went out before the buffers filled, ${pendingAtClose} were pending at close(); ${
          finished ? `all settled ${elapsed} ms after close()` : `${count - settled} still pending 10 s after close()`
        }`
        if (pendingAtClose === 0 || !finished || elapsed > 5000) throw new Error(detail)
        return detail
      } finally {
        openSockets.delete(socket)
      }
    },
  },
  {
    name: 'Response.url keeps the request fragment, across a redirect too',
    run: async () => {
      const direct = await fetchWithin(`${BASE}/get#part`, 5000)
      const redirected = await fetchWithin(`${BASE}/redirect/1#part`, 5000)
      const detail = `direct: ${direct.url}; redirected: ${redirected.url} (redirected ${redirected.redirected})`
      if (direct.url !== `${BASE}/get#part` || redirected.url !== `${BASE}/get#part` || !redirected.redirected) throw new Error(detail)
      return detail
    },
  },
  {
    name: 'a GET whose reused connection the server just closed is sent again, and a POST is not',
    run: async () => {
      const url = `${RAW_HEADERS_BASE}/once`
      const read = async (path: string, init?: FetchInit) => (await fetchWithin(path, 10000, init)).text()
      const gets: string[] = []
      for (let index = 0; index < 4; index++) gets.push(await read(url).catch(messageOf))
      const before = Number(await read(`${url}/posts`))
      const post = await rejectionMessage(read(url, { method: 'POST', body: 'x' }))
      const posts = Number(await read(`${url}/posts`)) - before
      const detail = `GETs: ${gets.join(', ')}; POST: ${post}, which the server got ${posts} time(s)`
      if (gets.some((text) => text !== 'ok') || !post.includes('connection was lost') || posts !== 1) throw new Error(detail)
      return detail
    },
  },
  {
    name: 'credentials in a fetch or WebSocket URL are refused',
    run: async () => {
      const fetched = await rejectionMessage(fetchWithin(`http://user:secret@127.0.0.1:${port()}/get`, 10000))
      let socket = ''
      try {
        new WebSocket(`ws://user:secret@127.0.0.1:${port()}/ws/echo`).close()
        socket = 'created'
      } catch (error) {
        socket = messageOf(error)
      }
      const detail = `fetch: ${fetched}; WebSocket: ${socket}`
      if (!fetched.includes('credentials') || !socket.includes('credentials')) throw new Error(detail)
      return detail
    },
  },
]

/** Runs every check once, in order, recording each in `probeState.network.windows` as it finishes. */
export function runWindowsNetworkChecks(serverPort: number, rawHeadersPort: number): void {
  const network = probeState.network
  configureTestServer(serverPort, rawHeadersPort)
  network.windows = ''
  network.windowsTotal = checks.length
  network.windowsDone = false
  void (async () => {
    for (const check of checks) {
      const started = Date.now()
      let passed = true
      let detail: string
      try {
        detail = await check.run()
      } catch (error) {
        passed = false
        detail = messageOf(error)
      }
      network.windows += `${passed ? 'PASS' : 'FAIL'}\t${Date.now() - started}\t${oneLine(check.name)}\t${oneLine(detail)}\n`
    }
    network.windowsDone = true
  })()
}

/**
 Makes 100 requests (reading half of the responses, dropping the others unread) and one whose body never ends, which
 JS drops after its head arrived. Then `probeState.network.lifetimes` is `ready`; the native self-test collects the
 garbage and expects no request left alive, and the endless one cancelled at the server (`/aborted?id=<id>`).
 */
export function startFetchLifetimes(serverPort: number, rawHeadersPort: number, id: string): void {
  const network = probeState.network
  configureTestServer(serverPort, rawHeadersPort)
  network.lifetimes = 'running'
  void (async () => {
    for (let index = 0; index < 100; index++) {
      const response = await fetchWithin(`${BASE}/get?index=${index}`, 10000)
      if (index % 2 === 0) await response.text()
    }
    const endless = await fetchWithin(`${BASE}/drip?count=1000000&interval=20&size=1024&id=${id}`, 10000)
    return endless.status
  })().then(
    (status) => {
      network.lifetimes = status === 200 ? 'ready' : `the endless response had status ${status}`
    },
    (error: unknown) => {
      network.lifetimes = `failed: ${oneLine(messageOf(error))}`
    },
  )
}
