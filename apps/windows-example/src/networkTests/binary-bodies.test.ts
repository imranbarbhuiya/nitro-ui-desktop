// Copied from nitro-ui v0.6.1 (unchanged since v0.5.0), apps/example/__tests__/binary-bodies.harness.ts (MIT, Copyright
// (c) 2026 Margelo), and run by the Windows self-test through ./harness. Changes for Windows are marked "Windows:". See
// THIRD_PARTY_LICENSES.md.

// Ported from react-native-nitro-fetch's example/__tests__/blob-binary.harness.ts at 28a1efd
// (https://github.com/margelo/react-native-nitro-fetch). MIT License, Copyright (c) 2025 Szymon Kapala.
// See THIRD_PARTY_LICENSES.md.
//
// Left out because Hermes and the runtime's fetch do not provide them: Blob, File, FileReader,
// Request, response.blob(), and streaming uploads.
import { describe, expect, it } from './harness'
import { BASE } from './testServer'

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function base64FromBytes(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0
    const hasB1 = i + 1 < bytes.length
    const hasB2 = i + 2 < bytes.length
    const b1 = hasB1 ? (bytes[i + 1] ?? 0) : 0
    const b2 = hasB2 ? (bytes[i + 2] ?? 0) : 0
    out += B64[b0 >> 2]
    out += B64[((b0 & 3) << 4) | (b1 >> 4)]
    out += hasB1 ? B64[((b1 & 15) << 2) | (b2 >> 6)] : '='
    out += hasB2 ? B64[b2 & 63] : '='
  }
  return out
}

// Every byte value, so any UTF-8 round-trip corrupts it.
const ALL_BYTES = new Uint8Array(256).map((_, i) => i)
const ALL_BYTES_B64 = base64FromBytes(ALL_BYTES)

async function postBytes(body: ArrayBuffer | ArrayBufferView): Promise<unknown> {
  const res = await fetch(`${BASE}/post`, {
    method: 'POST',
    body: body,
    headers: { 'Content-Type': 'application/octet-stream' },
  })
  expect(res.status).toBe(200)
  return res.json()
}

describe('binary request bodies', () => {
  it('ArrayBuffer body uploads byte-exact', async () => {
    expect(await postBytes(ALL_BYTES.buffer)).toMatchObject({ dataLength: 256, dataBase64: ALL_BYTES_B64 })
  })

  it('Uint8Array body uploads byte-exact', async () => {
    expect(await postBytes(ALL_BYTES)).toMatchObject({ dataLength: 256, dataBase64: ALL_BYTES_B64 })
  })

  it('typed-array view honours byteOffset and byteLength', async () => {
    const view = ALL_BYTES.subarray(10, 20)
    expect(await postBytes(view)).toMatchObject({ dataLength: 10, dataBase64: base64FromBytes(ALL_BYTES.slice(10, 20)) })
  })

  it('DataView body uploads byte-exact', async () => {
    const dv = new DataView(ALL_BYTES.buffer, 4, 8)
    expect(await postBytes(dv)).toMatchObject({ dataLength: 8, dataBase64: base64FromBytes(ALL_BYTES.slice(4, 12)) })
  })

  it('empty ArrayBuffer body sends no bytes', async () => {
    expect(await postBytes(new ArrayBuffer(0))).toMatchObject({ dataLength: 0 })
  })

  it('string bodies still round-trip as UTF-8', async () => {
    const res = await fetch(`${BASE}/post`, { method: 'POST', body: 'héllo' })
    expect(await res.json()).toMatchObject({ data: 'héllo' })
  })

  it('a payload larger than the upload buffer uploads byte-exact', async () => {
    const big = new Uint8Array(256 * 1024).map((_, i) => i % 256)
    expect(await postBytes(big)).toMatchObject({ dataLength: 256 * 1024, dataBase64: base64FromBytes(big) })
  })

  it('PUT with a binary body uploads byte-exact', async () => {
    const res = await fetch(`${BASE}/put`, {
      method: 'PUT',
      body: ALL_BYTES,
      headers: { 'Content-Type': 'application/octet-stream' },
    })
    expect(await res.json()).toMatchObject({ dataLength: 256, dataBase64: ALL_BYTES_B64 })
  })
})

describe('default Content-Type by body type', () => {
  // The test server echoes request headers in Title-Case.
  const echoOf = async (init: { body: string | Uint8Array | URLSearchParams; headers?: Record<string, string> }) => {
    const res = await fetch(`${BASE}/post`, { method: 'POST', ...init })
    return res.json()
  }

  it('string body defaults to text/plain', async () => {
    expect(await echoOf({ body: 'hi' })).toHaveProperty(['headers', 'Content-Type'], 'text/plain;charset=UTF-8')
  })

  it('URLSearchParams body defaults to form-urlencoded', async () => {
    const echo = await echoOf({ body: new URLSearchParams({ a: 'b' }) })
    expect(echo).toHaveProperty(['headers', 'Content-Type'], 'application/x-www-form-urlencoded;charset=UTF-8')
  })

  it('byte body defaults to application/octet-stream', async () => {
    expect(await echoOf({ body: ALL_BYTES })).toHaveProperty(['headers', 'Content-Type'], 'application/octet-stream')
  })

  it('an explicit Content-Type is never overridden', async () => {
    const echo = await echoOf({ body: ALL_BYTES, headers: { 'Content-Type': 'image/png' } })
    expect(echo).toHaveProperty(['headers', 'Content-Type'], 'image/png')
  })
})
