// An httpbin-style server for the networking tests in src/networkTests, which the native self-test
// (windows/native/SelfTest.cpp) starts and stops. Copied from nitro-ui v0.8.0 (unchanged since v0.5.0),
// apps/example/test-server/server.ts and rawHeaders.ts (MIT, Copyright (c) 2026 Margelo), which port the Express test
// server of react-native-nitro-fetch (MIT); see src/networkTests/THIRD_PARTY_LICENSES.md. Changes for Windows are
// marked "Windows:".
//
// Windows: both servers run in this one process, listen on free loopback ports (or PORT and RAW_HEADERS_PORT), print
// one line with the two ports for the self-test to read, and exit when their standard input closes, so they never
// outlive the self-test.
import { Buffer } from 'node:buffer'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { type AddressInfo, createServer as createNetServer, type Socket } from 'node:net'
import { createServer as createTlsServer } from 'node:tls'
import { deflateSync } from 'node:zlib'
import { selfSignedCertificate } from './certificate'
import { type ExifForm, icoAround, makeBmp, makeDeepPng, makeGif, makeIco, makeJpeg, makePng, makeTiff } from './images'

const port = Number(process.env.PORT ?? 0)
const rawHeadersPort = Number(process.env.RAW_HEADERS_PORT ?? 0)

// A 1x1 transparent PNG, which starts with the PNG signature.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

type SocketData = { path: string; params: URLSearchParams }

// httpbin reports request headers in Title-Case, like X-Test-Header.
function titleCase(name: string) {
  return name.split('-').map((part) => part === '' ? part : part[0]?.toUpperCase() + part.slice(1).toLowerCase()).join('-')
}

function headerRecord(request: Request) {
  const headers: Record<string, string> = {}
  request.headers.forEach((value, name) => {
    headers[titleCase(name)] = value
  })
  return headers
}

function baseInfo(request: Request, url: URL) {
  return {
    args: Object.fromEntries(url.searchParams),
    headers: headerRecord(request),
    origin: '127.0.0.1',
    url: request.url,
    method: request.method,
  }
}

async function echoBody(request: Request, url: URL) {
  const type = (request.headers.get('content-type') ?? '').toLowerCase()
  const bytes = Buffer.from(await request.arrayBuffer())
  const text = bytes.toString('utf8')
  let json: unknown = null
  if (type.includes('application/json') && text !== '') {
    try {
      json = JSON.parse(text)
    } catch {
      // Like httpbin, an invalid JSON body leaves `json` null.
    }
  }
  const form = type.includes('application/x-www-form-urlencoded') ? Object.fromEntries(new URLSearchParams(text)) : {}
  return Response.json({
    ...baseInfo(request, url),
    data: type.includes('application/x-www-form-urlencoded') ? '' : text,
    // Byte-exact copies, so binary bodies can be checked without UTF-8 decoding.
    dataBase64: bytes.toString('base64'),
    dataLength: bytes.length,
    json: json,
    form: form,
    files: {},
  })
}

function textBody(url: URL) {
  const phrase = url.searchParams.get('phrase') ?? ''
  const repeat = Math.max(0, Number.parseInt(url.searchParams.get('repeat') ?? '1', 10) || 0)
  const charset = url.searchParams.get('charset') ?? 'utf-8'
  const latin1 = /^"?iso-8859-1"?$/i.test(charset)
  let body = Buffer.from(phrase.repeat(repeat), latin1 ? 'latin1' : 'utf8')
  const invalid = url.searchParams.get('invalid')
  if (invalid !== null) body = Buffer.concat([body, Buffer.from(invalid, 'hex')])
  const headers = new Headers({ 'Content-Type': `text/plain; charset=${charset}`, 'Cache-Control': 'no-store' })
  if (url.searchParams.has('gzip')) {
    headers.set('Content-Encoding', 'gzip')
    return new Response(Bun.gzipSync(body), { headers: headers })
  }
  if (url.searchParams.has('chunked')) {
    // Bun sends a Content-Length for a stream that is complete up front, so each piece waits a tick.
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        for (let index = 0; index < body.length; index += 16384) {
          controller.enqueue(body.subarray(index, index + 16384))
          await Bun.sleep(0)
        }
        controller.close()
      },
    })
    return new Response(stream, { headers: headers })
  }
  return new Response(body, { headers: headers })
}

// Drip requests by `id`: whether the client went away before the last line.
// Windows: also slow requests (/delay) and sockets (/ws/echo) with an `id`, for the self-test's checks that a reload
// and the exit cancel them; read through /aborted?id= as well as /drip/aborted?id=.
const dripAborted = new Map<string, boolean>()

// Sends `count` lines of `size` bytes, `interval` milliseconds apart. `fail` drops the connection after that many lines.
function drip(request: Request, url: URL, server: Bun.Server<SocketData>) {
  const count = Number.parseInt(url.searchParams.get('count') ?? '5', 10)
  const interval = Number.parseInt(url.searchParams.get('interval') ?? '100', 10)
  const size = Math.max(1, Number.parseInt(url.searchParams.get('size') ?? '16', 10))
  const fail = url.searchParams.get('fail')
  const id = url.searchParams.get('id')
  if (id !== null) dripAborted.set(id, false)
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      for (let index = 0; index < count; index++) {
        if (index > 0) await Bun.sleep(interval)
        if (request.signal.aborted) {
          if (id !== null) dripAborted.set(id, true)
          return
        }
        if (fail !== null && index === Number.parseInt(fail, 10)) {
          // Goes idle past the connection timeout, so Bun drops the socket without ending the body.
          server.timeout(request, 1)
          await Bun.sleep(3000)
          return
        }
        controller.enqueue(Buffer.from(`${String(index).padStart(size - 1, '0')}\n`))
      }
      controller.close()
    },
  })
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' } })
}

// Sends `text` as UTF-8, `step` bytes at a time, `interval` milliseconds apart, splitting multi-byte characters.
function trickle(url: URL) {
  const bytes = Buffer.from(url.searchParams.get('text') ?? '', 'utf8')
  const step = Math.max(1, Number.parseInt(url.searchParams.get('step') ?? '1', 10))
  const interval = Number.parseInt(url.searchParams.get('interval') ?? '20', 10)
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      for (let index = 0; index < bytes.length; index += step) {
        if (index > 0) await Bun.sleep(interval)
        controller.enqueue(bytes.subarray(index, index + step))
      }
      controller.close()
    },
  })
  // Without nosniff, URLSession holds back the first 512 bytes of text/plain to sniff the content type.
  return new Response(stream, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' } })
}

function delayed(request: Request, url: URL, server: Bun.Server<SocketData>, seconds: number) {
  // Windows: without this Bun drops the silent connection after 10 seconds, which would read as the client's abort.
  server.timeout(request, 0)
  const id = url.searchParams.get('id')
  if (id !== null) dripAborted.set(id, false)
  return new Promise<Response>((resolve) => {
    const timer = setTimeout(() => resolve(Response.json(baseInfo(request, url))), seconds * 1000)
    request.signal.addEventListener('abort', () => {
      clearTimeout(timer)
      if (id !== null) dripAborted.set(id, true)
    })
  })
}

// Windows: the self-test's checks of the WinHTTP setup (src/networkTests/windowsChecks.ts).
// Requests to /ntlm by `id`: how many came, and whether one carried Windows credentials. The server answers the first
// with a bare NTLM challenge and any that carries an NTLM or Negotiate token with 403, never with a server challenge, so
// no client ever computes a response from the user's password; the token itself is neither kept nor logged.
const ntlmRequests = new Map<string, { requests: number; carried: boolean }>()
// The close code each WebSocket with an `id` closed with, as the server received it.
const closeCodes = new Map<string, number>()
// Two TLS endpoints with a certificate no client trusts: one that speaks only TLS 1.0, one TLS 1.2 and 1.3. What each
// saw: completed handshakes, handshakes that failed on the protocol version, and other failures.
type TlsState = { port: number; handshakes: number; protocolErrors: number; otherErrors: string[] }
const tls: Record<'tls10' | 'tls12', TlsState> = {
  tls10: { port: 0, handshakes: 0, protocolErrors: 0, otherErrors: [] },
  tls12: { port: 0, handshakes: 0, protocolErrors: 0, otherErrors: [] },
}
const certificate = selfSignedCertificate()
for (const [name, minVersion, maxVersion] of [['tls10', 'TLSv1', 'TLSv1'], ['tls12', 'TLSv1.2', 'TLSv1.3']] as const) {
  const state = tls[name]
  const endpoint = createTlsServer({ ...certificate, minVersion: minVersion, maxVersion: maxVersion }, (socket) => {
    state.handshakes++
    socket.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok')
  })
  endpoint.on('tlsClientError', (error: Error & { code?: string }) => {
    const code = error.code ?? error.message
    if (/PROTOCOL_VERSION|UNSUPPORTED_PROTOCOL|VERSION_TOO_LOW|WRONG_VERSION/i.test(code)) state.protocolErrors++
    else state.otherErrors.push(code)
  })
  endpoint.listen(0, '127.0.0.1', () => {
    state.port = (endpoint.address() as AddressInfo).port
  })
}

// Raw TCP endpoints, on loopback: `wire` records the request head exactly as it arrived (Bun.serve normalizes headers),
// and `stall` completes a WebSocket handshake, then stops reading, so the client's sends block once the buffers fill.
const wire = { port: 0, heads: [] as string[] }
const stall = { port: 0, connections: 0 }

/** Calls `onHead` with the request head once the blank line after it arrived. */
function readHead(socket: Socket, onHead: (head: string) => void) {
  let received = Buffer.alloc(0)
  const onData = (chunk: Buffer) => {
    received = Buffer.concat([received, chunk])
    const end = received.indexOf('\r\n\r\n')
    if (end < 0) return
    socket.off('data', onData)
    onHead(received.subarray(0, end).toString('latin1'))
  }
  socket.on('data', onData)
  socket.on('error', () => {})
}

const wireServer = createNetServer((socket) => {
  readHead(socket, (head) => {
    wire.heads.push(head)
    socket.end('HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
  })
})
wireServer.listen(0, '127.0.0.1', () => {
  wire.port = (wireServer.address() as AddressInfo).port
})

const stallServer = createNetServer((socket) => {
  readHead(socket, (head) => {
    stall.connections++
    const key = /^sec-websocket-key:\s*(.+)$/im.exec(head)?.[1]?.trim() ?? ''
    const accept = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
    // Never reads again: the client's frames pile up in the socket buffers.
    socket.pause()
  })
})
stallServer.listen(0, '127.0.0.1', () => {
  stall.port = (stallServer.address() as AddressInfo).port
})

// Windows: images for the image checks (test-server/images.ts makes them), each request counted by `id`:
// - `/image/png`: one color (`r`, `g`, `b`), `w` by `h`, grayscale when `gray`;
// - `/image/header`: a PNG whose header claims `w` by `h` but holds almost no pixel data (as a decompression bomb does);
// - `/image/truncated`: a PNG cut in the middle of its pixels; `/image/corrupt`: pixel data that is not a zlib stream;
//   `/image/garbage`: not an image at all;
// - `/image/tiff`: deflate (or `raw`) RGB in one strip, with an `orientation` tag, one color or the `quadrants`,
//   big-endian when `mm`;
// - `/image/jpeg`: one color, baseline or `progressive`, with an EXIF `orientation`;
//   a baseline one may have a scan per component (`separate`), and either a `stray` byte before its frame header,
//   and its EXIF segment big-endian, after an XMP segment, or broken (`exif`: `mm`, `xmp`, `offset`, `type`, `cut`);
// - `/image/gif`, `/image/bmp`: the quadrants; `/image/ico`: one PNG of one color;
// - `/image/deep`: a transparent 16-bit RGBA PNG, `interlaced` or not, about a thousandth of its size in zeros;
// - `/image/icodeep`: an ICO around that PNG.
// Each is capped in size, and the cache of generated images in entries, so a request cannot make this loopback server
// allocate without bound.
const imageRequests = new Map<string, number>()
const imageCache = new Map<string, Buffer>()
const IMAGE_CACHE_ENTRIES = 32

function image(url: URL, kind: string | undefined): Response {
  const id = url.searchParams.get('id') ?? ''
  if (kind === 'count') return Response.json({ requests: imageRequests.get(id) ?? 0 })
  imageRequests.set(id, (imageRequests.get(id) ?? 0) + 1)
  const width = Number(url.searchParams.get('w') ?? 1)
  const height = Number(url.searchParams.get('h') ?? 1)
  const gray = url.searchParams.has('gray')
  const rgb = [Number(url.searchParams.get('r') ?? 0), Number(url.searchParams.get('g') ?? 0), Number(url.searchParams.get('b') ?? 0)] as const
  const headers = { 'Content-Type': 'image/png' }
  const pixels = width * height
  if (!(Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0)) return new Response('Bad size', { status: 400 })
  const generated = (limit: number, make: () => Buffer, type: string) => {
    if (pixels > limit) return new Response(`At most ${limit} pixels`, { status: 400 })
    const key = `${kind}${url.search.replace(/[?&]id=[^&]*/, '')}`
    const cached = imageCache.get(key) ?? make()
    imageCache.delete(key)
    imageCache.set(key, cached)
    // The least recently used go first.
    for (const old of imageCache.keys()) {
      if (imageCache.size <= IMAGE_CACHE_ENTRIES) break
      imageCache.delete(old)
    }
    return new Response(cached, { headers: { 'Content-Type': type } })
  }
  const orientation = url.searchParams.has('orientation') ? Number(url.searchParams.get('orientation')) : undefined
  if (kind === 'png') return generated(100_000_000, () => makePng(width, height, gray, rgb), 'image/png')
  if (kind === 'tiff') {
    return generated(64 * 1024 * 1024, () => makeTiff(width, height, orientation, url.searchParams.has('quadrants'), rgb, url.searchParams.has('raw'), url.searchParams.has('mm')), 'image/tiff')
  }
  if (kind === 'jpeg') {
    // A JPEG keeps its sides in 16 bits.
    if (width > 65535 || height > 65535) return new Response('A JPEG is at most 65535 pixels a side', { status: 400 })
    const exif = (url.searchParams.get('exif') ?? 'ii') as ExifForm
    const layout = { separateScans: url.searchParams.has('separate'), strayByte: url.searchParams.has('stray'), exif }
    return generated(16384 * 16384, () => makeJpeg(width, height, rgb, url.searchParams.has('progressive'), orientation, layout), 'image/jpeg')
  }
  if (kind === 'gif') return generated(1024 * 1024, () => makeGif(width, height), 'image/gif')
  if (kind === 'bmp') return generated(4096 * 4096, () => makeBmp(width, height), 'image/bmp')
  if (kind === 'ico') return generated(256 * 256, () => makeIco(width, height, rgb), 'image/x-icon')
  if (kind === 'deep') return generated(16384 * 16384, () => makeDeepPng(width, height, url.searchParams.has('interlaced')), 'image/png')
  if (kind === 'icodeep') return generated(16384 * 16384, () => icoAround(makeDeepPng(width, height, true), width, height), 'image/x-icon')
  if (kind === 'header') return new Response(makePng(width, height, true, [0, 0, 0], deflateSync(Buffer.alloc(64))), { headers: headers })
  if (kind === 'truncated') {
    // Noise, so the pixel data does not compress away and the cut lands in its middle.
    const rows = Buffer.alloc(64 * (1 + 64 * 3))
    for (let index = 0; index < rows.length; index++) rows[index] = index % (1 + 64 * 3) === 0 ? 0 : (index * 7919) % 251
    const whole = makePng(64, 64, false, [0, 0, 0], deflateSync(rows))
    return new Response(whole.subarray(0, Math.floor(whole.length / 2)), { headers: headers })
  }
  if (kind === 'corrupt') return new Response(makePng(64, 64, false, [0, 0, 0], Buffer.from('this is not a zlib stream of pixels')), { headers: headers })
  if (kind === 'garbage') return new Response('these bytes are not an image of any format', { headers: headers })
  return new Response('Not found', { status: 404 })
}

function ntlm(request: Request, url: URL) {
  const id = url.searchParams.get('id') ?? ''
  const state = ntlmRequests.get(id) ?? { requests: 0, carried: false }
  ntlmRequests.set(id, state)
  state.requests++
  if (/^(NTLM|Negotiate)\s/i.test(request.headers.get('authorization') ?? '')) {
    state.carried = true
    return new Response('Windows credentials are refused here.', { status: 403 })
  }
  return new Response('Authentication required', { status: 401, headers: { 'WWW-Authenticate': 'NTLM' } })
}

const server = Bun.serve<SocketData>({
  port: port,
  // Windows: loopback only.
  hostname: '127.0.0.1',
  async fetch(request, server) {
    const url = new URL(request.url)
    const path = url.pathname
    const segments = path.split('/').filter((segment) => segment !== '')
    const [first, second] = segments

    if (first === 'ws') {
      if (server.upgrade(request, { data: { path: path, params: url.searchParams } })) return undefined
      return new Response('Expected a WebSocket upgrade', { status: 400 })
    }
    // Windows: the checks of src/networkTests/windowsChecks.ts.
    if (path === '/ws-redirect') return new Response(null, { status: 302, headers: { Location: '/ws/echo' } })
    if (path === '/ntlm') return ntlm(request, url)
    if (path === '/ntlm/state') return Response.json(ntlmRequests.get(url.searchParams.get('id') ?? '') ?? null)
    if (path === '/closed') return Response.json({ code: closeCodes.get(url.searchParams.get('id') ?? '') ?? null })
    if (path === '/tls') return Response.json(tls)
    if (path === '/wire') return Response.json(wire)
    if (first === 'image') return image(url, second)
    if (path === '/stall') return Response.json(stall)
    if (path === '/cookies/set') {
      // Each query parameter becomes a cookie; an empty value removes it.
      const headers = new Headers()
      for (const [name, value] of url.searchParams) headers.append('Set-Cookie', `${name}=${value}; Path=/${value === '' ? '; Max-Age=0' : ''}`)
      return new Response('ok', { headers: headers })
    }
    if (path === '/get') return Response.json(baseInfo(request, url))
    if (path === '/headers') return Response.json({ headers: headerRecord(request) })
    if (['post', 'put', 'patch', 'delete', 'anything'].includes(first ?? '')) return echoBody(request, url)
    if (first === 'status' && second !== undefined) {
      const status = Number.parseInt(second, 10)
      return new Response(null, { status: Number.isFinite(status) ? status : 200 })
    }
    if (first === 'charset' && second !== undefined) {
      return new Response(Buffer.from('café crème', 'latin1'), { headers: { 'Content-Type': `text/plain; charset=${decodeURIComponent(second)}` } })
    }
    if (first === 'redirect') {
      const remaining = Number.parseInt(second ?? '1', 10) || 1
      return new Response(null, { status: 302, headers: { Location: remaining > 1 ? `/redirect/${remaining - 1}` : '/get' } })
    }
    if (path === '/image/png') return new Response(png, { headers: { 'Content-Type': 'image/png' } })
    if (first === 'bytes') {
      const size = Math.max(0, Number.parseInt(second ?? '0', 10) || 0)
      const bytes = new Uint8Array(size)
      for (let index = 0; index < size; index++) bytes[index] = index % 256
      return new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream' } })
    }
    if (path === '/text') return textBody(url)
    if (path === '/drip') return drip(request, url, server)
    if (path === '/drip/aborted' || path === '/aborted') return Response.json({ aborted: dripAborted.get(url.searchParams.get('id') ?? '') ?? null })
    if (path === '/trickle') return trickle(url)
    if (first === 'delay') return delayed(request, url, server, Math.min(60, Math.max(0, Number.parseInt(second ?? '0', 10) || 0)))
    return new Response('Not found', { status: 404 })
  },
  websocket: {
    // Windows: room for the 17 MiB message of /ws/big, in both directions.
    maxPayloadLength: 64 * 1024 * 1024,
    backpressureLimit: 64 * 1024 * 1024,
    open(socket) {
      const id = socket.data.params.get('id')
      if (id !== null) dripAborted.set(id, false)
      const delay = Number(socket.data.params.get('delay') ?? 200)
      if (socket.data.path === '/ws/big') {
        // Windows: one binary message of `size` bytes.
        socket.send(new Uint8Array(Number(socket.data.params.get('size') ?? 0)).fill(7))
      } else if (socket.data.path === '/ws/close') {
        const code = Number(socket.data.params.get('code') ?? 1011)
        const reason = socket.data.params.get('reason') ?? 'server shutdown'
        setTimeout(() => socket.close(code, reason), delay)
      } else if (socket.data.path === '/ws/kill') {
        // Drops the connection without a close frame.
        setTimeout(() => socket.terminate(), delay)
      }
    },
    message(socket, message) {
      socket.send(message)
    },
    close(socket, code) {
      const id = socket.data.params.get('id')
      if (id !== null) {
        dripAborted.set(id, true)
        closeCodes.set(id, code)
      }
    },
  },
})

// Serves responses whose headers Bun.serve rewrites, such as a 304 that keeps its Content-Length.
// Windows: /once answers one request on each connection and closes the connection on the next, as a server does whose
// idle timeout runs out just as a request arrives. /once/posts says how many POSTs it got.
const answered = new WeakSet<object>()
let posts = 0
const rawHeaders = createServer((request, response) => {
  if (request.url === '/once') {
    if (request.method === 'POST') posts++
    if (answered.has(request.socket)) {
      request.socket.destroy()
      return
    }
    answered.add(request.socket)
    response.end('ok')
    return
  }
  if (request.url === '/once/posts') {
    response.end(String(posts))
    return
  }
  if (request.url === '/not-modified') {
    response.writeHead(304, { 'Content-Length': '1000000' })
    response.end()
    return
  }
  response.writeHead(404)
  response.end()
})

rawHeaders.listen(rawHeadersPort, '127.0.0.1', () => {
  // Windows: the line the self-test waits for.
  console.log(`NITRO_TEST_SERVER ${server.port} ${(rawHeaders.address() as AddressInfo).port}`)
})

// Windows: the self-test holds this process's standard input open. When it closes (the app exited, or crashed), stop.
process.stdin.on('close', () => process.exit(0))
process.stdin.on('end', () => process.exit(0))
process.stdin.resume()
