// Copied from nitro-ui v0.6.1 (unchanged since v0.5.0), apps/example/__tests__/fetch.harness.ts (MIT, Copyright (c)
// 2026 Margelo), and run by the Windows self-test through ./harness. Changes for Windows are marked "Windows:". See
// THIRD_PARTY_LICENSES.md.

// Ported from react-native-nitro-fetch's example/__tests__/nitrofetch.harness.ts at 28a1efd
// (https://github.com/margelo/react-native-nitro-fetch). MIT License, Copyright (c) 2025 Szymon Kapala.
// See THIRD_PARTY_LICENSES.md.
//
// Left out because nitro-networking does not have these features: prefetching, worklets,
// XMLHttpRequest, the HTTP cache, redirect and timeout options, request priorities, FormData
// bodies, and the raw NitroFetch client. Streaming bodies are covered in streaming.harness.ts.
import { Platform } from 'nitro-ui-core'
import { describe, expect, it } from './harness'
import { BASE, RAW_HEADERS_BASE, rejectionOf } from './testServer'

const blockJsThread = (ms: number) => {
  const until = Date.now() + ms
  while (Date.now() < until) {}
}

const timeoutReason = () => {
  const reason = new Error('signal timed out')
  reason.name = 'TimeoutError'
  return reason
}

// Aborts after the native request has finished while JavaScript was blocked, then reports how the fetch settled.
const abortAfterNativeDone = async (reason?: unknown) => {
  const controller = new AbortController()
  const pending = fetch(`${BASE}/delay/1`, { signal: controller.signal })
  await new Promise<void>((resolve) => setTimeout(resolve, 100))
  blockJsThread(2000)
  controller.abort(reason)
  return Promise.race([
    pending.then(
      () => 'resolved',
      (error: unknown) => error instanceof Error ? error.name : 'rejected',
    ),
    new Promise((resolve) => setTimeout(() => resolve('hung'), 3000)),
  ])
}

describe('Fetch - Basic GET', () => {
  it('returns status 200 and ok=true for successful GET', async () => {
    const res = await fetch(`${BASE}/get`)
    expect(res.status).toBe(200)
    expect(res.ok).toBe(true)
    expect(res.url).toContain('/get')
  })

  it('text() returns a non-empty string', async () => {
    const res = await fetch(`${BASE}/get`)
    const text = await res.text()
    expect(typeof text).toBe('string')
    expect(text.length).toBeGreaterThan(0)
  })

  it('json() returns object with url property', async () => {
    const res = await fetch(`${BASE}/get`)
    const body = await res.json()
    expect(typeof body).toBe('object')
    expect(body).toHaveProperty('url')
  })

  it('status 404 → ok=false, status=404', async () => {
    const res = await fetch(`${BASE}/status/404`)
    expect(res.ok).toBe(false)
    expect(res.status).toBe(404)
  })

  it('status 500 → ok=false, status=500', async () => {
    const res = await fetch(`${BASE}/status/500`)
    expect(res.ok).toBe(false)
    expect(res.status).toBe(500)
  })

  it('clone() returns response with same status and ok', async () => {
    const res = await fetch(`${BASE}/get`)
    const cloned = res.clone()
    expect(cloned.status).toBe(res.status)
    expect(cloned.ok).toBe(res.ok)
  })
})

describe('Fetch - Response charset', () => {
  for (const value of ['iso-8859-1', 'ISO-8859-1', '"iso-8859-1"']) {
    it(`decodes a body declared as charset=${value}`, async () => {
      const res = await fetch(`${BASE}/charset/${encodeURIComponent(value)}`)
      expect(await res.text()).toBe('café crème')
    })
  }
})

describe('Fetch - HTTP Methods', () => {
  it('POST JSON body → json().json.x === 1', async () => {
    const res = await fetch(`${BASE}/post`, {
      method: 'POST',
      body: JSON.stringify({ x: 1 }),
      headers: { 'Content-Type': 'application/json' },
    })
    const body = await res.json()
    expect(body).toMatchObject({ json: { x: 1 } })
  })

  it('PUT → status 200', async () => {
    const res = await fetch(`${BASE}/put`, {
      method: 'PUT',
      body: '{}',
      headers: { 'Content-Type': 'application/json' },
    })
    expect(res.status).toBe(200)
  })

  it('PATCH → status 200', async () => {
    const res = await fetch(`${BASE}/patch`, {
      method: 'PATCH',
      body: '{}',
      headers: { 'Content-Type': 'application/json' },
    })
    expect(res.status).toBe(200)
  })

  it('DELETE → status 200', async () => {
    const res = await fetch(`${BASE}/delete`, { method: 'DELETE' })
    expect(res.status).toBe(200)
  })
})

describe('Fetch - Request Body Types', () => {
  it('string body → json().data contains the string', async () => {
    const bodyString = 'hello-nitro'
    const res = await fetch(`${BASE}/post`, {
      method: 'POST',
      body: bodyString,
      headers: { 'Content-Type': 'text/plain' },
    })
    const body = await res.json()
    expect(body).toMatchObject({ data: expect.stringContaining(bodyString) })
  })

  it('URLSearchParams body → echoed form or data', async () => {
    const params = new URLSearchParams({ foo: 'bar' })
    const res = await fetch(`${BASE}/post`, {
      method: 'POST',
      body: params.toString(),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    })
    const body = await res.json()
    const hasForm = expect.objectContaining({ form: { foo: 'bar' } }).asymmetricMatch(body)
    const hasData = expect.objectContaining({ data: expect.stringContaining('foo=bar') }).asymmetricMatch(body)
    expect(hasForm || hasData).toBe(true)
  })
})

describe('Fetch - Response Headers', () => {
  it('custom request header echoed by the server', async () => {
    const res = await fetch(`${BASE}/headers`, {
      headers: { 'X-Test-Header': 'nitro' },
    })
    const body = await res.json()
    expect(body).toMatchObject({ headers: { 'X-Test-Header': 'nitro' } })
  })

  it('headers.get("content-type") returns non-null string', async () => {
    const res = await fetch(`${BASE}/get`)
    const ct = res.headers.get('content-type')
    expect(ct).not.toBeNull()
    expect(typeof ct).toBe('string')
  })

  it('headers.get is case-insensitive', async () => {
    const res = await fetch(`${BASE}/get`)
    const lower = res.headers.get('content-type')
    const upper = res.headers.get('CONTENT-TYPE')
    expect(lower).toBe(upper)
  })

  it('headers.has("content-type") returns true', async () => {
    const res = await fetch(`${BASE}/get`)
    expect(res.headers.has('content-type')).toBe(true)
  })

  it('headers.has("x-nonexistent-header") returns false', async () => {
    const res = await fetch(`${BASE}/get`)
    expect(res.headers.has('x-nonexistent-header')).toBe(false)
  })

  it('headers.forEach iterates at least one entry', async () => {
    const res = await fetch(`${BASE}/get`)
    let count = 0
    res.headers.forEach(() => {
      count++
    })
    expect(count).toBeGreaterThan(0)
  })
})

describe('Fetch - Response bodies', () => {
  const MIXED = 'Zürich 日本語 данные 😀 '
  const CJK = '日本語のテキストを読む。'

  const textUrl = (phrase: string, repeat: number, query = '') =>
    `${BASE}/text?phrase=${encodeURIComponent(phrase)}&repeat=${repeat}${query}`

  const firstDifference = (a: string, b: string) => {
    const n = Math.min(a.length, b.length)
    for (let i = 0; i < n; i++) {
      if (a.charCodeAt(i) !== b.charCodeAt(i)) return i
    }
    return a.length === b.length ? -1 : n
  }

  // Hermes interprets this bundle, so a per-byte callback over megabytes takes many seconds on a phone.
  // Compare 32-bit words first, then the bytes of the word that differs and the unaligned tail.
  const firstByteMismatch = (bytes: Uint8Array, expected: Uint8Array) => {
    const length = Math.min(bytes.length, expected.length)
    const words = Math.floor(length / 4)
    const left = new Uint32Array(bytes.buffer, bytes.byteOffset, words)
    const right = new Uint32Array(expected.buffer, expected.byteOffset, words)
    let start = words * 4
    for (let word = 0; word < words; word++) {
      if (left[word] !== right[word]) {
        start = word * 4
        break
      }
    }
    for (let index = start; index < length; index++) {
      if (bytes[index] !== expected[index]) return index
    }
    return bytes.length === expected.length ? -1 : length
  }

  // Bytes 0, 1, ..., 255, 0, 1, ... built by doubling with copyWithin.
  const countingBytes = (length: number) => {
    const bytes = new Uint8Array(length)
    bytes.set(new Uint8Array(256).map((_, i) => i).subarray(0, length))
    for (let filled = 256; filled < length; filled *= 2) bytes.copyWithin(filled, 0, filled)
    return bytes
  }

  it('HEAD with a Content-Length has an empty body', async () => {
    const res = await fetch(`${BASE}/bytes/1000000`, { method: 'HEAD' })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-length')).toBe('1000000')
    expect((await res.arrayBuffer()).byteLength).toBe(0)
  })

  it('304 with a Content-Length has an empty body', async () => {
    const res = await fetch(`${RAW_HEADERS_BASE}/not-modified`)
    expect(res.status).toBe(304)
    expect(res.headers.get('content-length')).toBe('1000000')
    expect((await res.arrayBuffer()).byteLength).toBe(0)
  })

  it('reads a gzip body much larger than its Content-Length', async () => {
    const res = await fetch(textUrl(MIXED, 20000, '&gzip=1'))
    // Windows: WinHTTP decodes gzip and deflate itself and takes Content-Encoding (and Content-Length) out of the headers.
    expect(res.headers.get('content-encoding')).toBe((Platform.OS as string) === 'windows' ? null : 'gzip')
    expect(firstDifference(await res.text(), MIXED.repeat(20000))).toBe(-1)
  })

  it('reads a chunked body without a Content-Length', async () => {
    const res = await fetch(textUrl(MIXED, 20000, '&chunked=1'))
    expect(res.headers.get('content-length')).toBe(null)
    expect(firstDifference(await res.text(), MIXED.repeat(20000))).toBe(-1)
  })

  it('reads a body larger than 1 MB byte-exact', async () => {
    const n = 3 * 1024 * 1024 + 7
    const res = await fetch(`${BASE}/bytes/${n}`)
    const bytes = new Uint8Array(await res.arrayBuffer())
    expect(bytes.length).toBe(n)
    expect(firstByteMismatch(bytes, countingBytes(n))).toBe(-1)
  })

  it('decodes CJK text natively', async () => {
    const res = await fetch(textUrl(CJK, 20000))
    expect(firstDifference(await res.text(), CJK.repeat(20000))).toBe(-1)
  })

  it('hands invalid UTF-8 to JS as exact bytes', async () => {
    for (const tail of ['eda080', 'c0af', '80', 'e381', 'e38141', 'f4908080', 'f5808080']) {
      const url = textUrl('abc', 1000, `&invalid=${tail}`)
      const tailBytes = (tail.match(/../g) ?? []).map((h) => Number.parseInt(h, 16))
      const expected = Uint8Array.from({ length: 3000 + tailBytes.length }, (_, i) => i < 3000 ? 97 + (i % 3) : tailBytes[i - 3000] ?? 0)
      const res = await fetch(url)
      const bytes = new Uint8Array(await res.arrayBuffer())
      expect(bytes.length).toBe(3000 + tailBytes.length)
      expect(firstByteMismatch(bytes, expected)).toBe(-1)
    }
  })

  it('decodes text in the charset the Content-Type declares', async () => {
    const phrase = 'café crème brûlée '
    const res = await fetch(textUrl(phrase, 100, '&charset=iso-8859-1'))
    expect(await res.text()).toBe(phrase.repeat(100))
  })

  it('completes 50 concurrent requests with their own bodies', async () => {
    const results = await Promise.all(
      Array.from({ length: 50 }, async (_, i) => {
        const phrase = `r${i};`
        const repeat = 1 + ((i * 7919) % 40000)
        const res = await fetch(textUrl(phrase, repeat))
        return firstDifference(await res.text(), phrase.repeat(repeat))
      }),
    )
    expect(results.filter((d) => d !== -1)).toEqual([])
  })
})

describe('Fetch - Redirects', () => {
  it('follows redirect → redirected=true, status=200', async () => {
    const res = await fetch(`${BASE}/redirect/1`)
    expect(res.redirected).toBe(true)
    expect(res.status).toBe(200)
  })
})

describe('Fetch - AbortController', () => {
  it('pre-aborted signal throws AbortError synchronously', async () => {
    const controller = new AbortController()
    controller.abort()
    const error = await rejectionOf(fetch(`${BASE}/get`, { signal: controller.signal }))
    expect(error).toHaveProperty('name', 'AbortError')
  })

  it('abort mid-flight cancels a slow request', async () => {
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 100)
    const t0 = Date.now()
    const error = await rejectionOf(fetch(`${BASE}/delay/20`, { signal: controller.signal }))
    const elapsed = Date.now() - t0
    expect(error).toHaveProperty('name', 'AbortError')
    // Should cancel well before the 20s delay completes
    expect(elapsed).toBeLessThan(5000)
  })

  it('abort after native has finished still rejects', async () => {
    expect(await abortAfterNativeDone()).toBe('AbortError')
  })

  it('pre-aborted signal rejects with signal.reason', async () => {
    const controller = new AbortController()
    const reason = timeoutReason()
    controller.abort(reason)
    expect(await rejectionOf(fetch(`${BASE}/get`, { signal: controller.signal }))).toBe(reason)
  })

  it('abort mid-flight rejects with signal.reason', async () => {
    const controller = new AbortController()
    const reason = timeoutReason()
    setTimeout(() => controller.abort(reason), 100)
    expect(await rejectionOf(fetch(`${BASE}/delay/20`, { signal: controller.signal }))).toBe(reason)
  })

  it('abort after native has finished rejects with signal.reason', async () => {
    expect(await abortAfterNativeDone(timeoutReason())).toBe('TimeoutError')
  })

  it('normal fetch with signal (not aborted) succeeds', async () => {
    const controller = new AbortController()
    const res = await fetch(`${BASE}/get`, { signal: controller.signal })
    expect(res.status).toBe(200)
    expect(res.ok).toBe(true)
  })

  it('fetch without signal still works', async () => {
    const res = await fetch(`${BASE}/get`)
    expect(res.status).toBe(200)
    expect(res.ok).toBe(true)
  })
})

describe('Fetch - URLs', () => {
  it('request with an unparseable URL rejects', async () => {
    for (const url of ['https://exa mple.com', 'https://[']) {
      expect(await rejectionOf(fetch(url))).toBeInstanceOf(Error)
    }
  })

  it('request with a space in the path or query succeeds', async () => {
    for (const url of [`${BASE}/anything/a b`, `${BASE}/get?q=a b`]) {
      const res = await fetch(url)
      expect(res.status).toBe(200)
    }
  })
})
