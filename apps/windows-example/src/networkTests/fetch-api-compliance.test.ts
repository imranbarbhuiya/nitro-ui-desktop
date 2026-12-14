// Copied from nitro-ui v0.6.1 (unchanged since v0.5.0), apps/example/__tests__/fetch-api-compliance.harness.ts (MIT,
// Copyright (c) 2026 Margelo), and run by the Windows self-test through ./harness. Changes for Windows are marked
// "Windows:". See THIRD_PARTY_LICENSES.md.

// Ported from react-native-nitro-fetch's example/__tests__/fetch-api-compliance.harness.ts at 28a1efd
// (https://github.com/margelo/react-native-nitro-fetch). MIT License, Copyright (c) 2025 Szymon Kapala.
// See THIRD_PARTY_LICENSES.md.
//
// Left out because the runtime's fetch does not have these features: Request, Response constructors
// and static methods, body streams, blob(), bytes(), formData(), and the redirect, cache and
// credentials options.
import { describe, expect, it } from './harness'
import { BASE, rejectionOf } from './testServer'

describe('Headers - Construction', () => {
  it('constructs from plain object', () => {
    const h = new Headers({
      'Content-Type': 'text/plain',
      'Accept': 'application/json',
    })
    expect(h.get('content-type')).toBe('text/plain')
    expect(h.get('accept')).toBe('application/json')
  })

  it('constructs from tuple array', () => {
    const h = new Headers([
      ['x-foo', 'bar'],
      ['x-baz', 'qux'],
    ])
    expect(h.get('x-foo')).toBe('bar')
    expect(h.get('x-baz')).toBe('qux')
  })

  it('constructs from another Headers instance', () => {
    const original = new Headers({ 'X-Custom': 'value' })
    const copy = new Headers(original)
    expect(copy.get('x-custom')).toBe('value')
  })

  it('constructs empty', () => {
    const h = new Headers()
    expect(h.has('anything')).toBe(false)
  })
})

describe('Headers - Mutation', () => {
  it('append() comma-combines values', () => {
    const h = new Headers({ Accept: 'text/html' })
    h.append('Accept', 'application/json')
    expect(h.get('accept')).toBe('text/html, application/json')
  })

  it('set() replaces existing value', () => {
    const h = new Headers({ Accept: 'text/html' })
    h.set('Accept', 'application/json')
    expect(h.get('accept')).toBe('application/json')
  })

  it('delete() removes header', () => {
    const h = new Headers({ 'X-Remove': 'yes' })
    expect(h.has('x-remove')).toBe(true)
    h.delete('X-Remove')
    expect(h.has('x-remove')).toBe(false)
  })

  it('getSetCookie() returns array of values', () => {
    const h = new Headers()
    h.append('Set-Cookie', 'a=1')
    h.append('Set-Cookie', 'b=2')
    expect(h.getSetCookie()).toEqual(['a=1', 'b=2'])
  })
})

describe('Headers - Iteration', () => {
  it('for...of iterates entries', () => {
    const h = new Headers({ 'X-A': '1', 'X-B': '2' })
    const pairs: [string, string][] = []
    for (const [key, value] of h) {
      pairs.push([key, value])
    }
    expect(pairs.length).toBe(2)
  })

  it('entries() yields [key, value] pairs', () => {
    const h = new Headers({ 'X-Test': 'val' })
    expect(Array.from(h.entries())).toEqual([['x-test', 'val']])
  })

  it('keys() yields header names', () => {
    const h = new Headers({ 'X-Key': 'v' })
    expect(Array.from(h.keys())).toEqual(['x-key'])
  })

  it('values() yields header values', () => {
    const h = new Headers({ 'X-Val': 'hello' })
    expect(Array.from(h.values())).toEqual(['hello'])
  })
})

describe('Headers - Case Insensitivity', () => {
  it('get/has/set/delete are all case-insensitive', () => {
    const h = new Headers({ 'Content-Type': 'text/plain' })
    expect(h.get('content-type')).toBe('text/plain')
    expect(h.get('CONTENT-TYPE')).toBe('text/plain')
    expect(h.has('Content-Type')).toBe(true)
    h.set('CONTENT-TYPE', 'application/json')
    expect(h.get('content-type')).toBe('application/json')
    h.delete('Content-Type')
    expect(h.has('content-type')).toBe(false)
  })
})

describe('Headers - Sorted Iteration', () => {
  it('keys() yields in alphabetical order', () => {
    const h = new Headers({ 'z-header': '1', 'a-header': '2', 'm-header': '3' })
    expect(Array.from(h.keys())).toEqual(['a-header', 'm-header', 'z-header'])
  })

  it('entries() yields in alphabetical order by key', () => {
    const h = new Headers({ 'x-beta': 'b', 'x-alpha': 'a' })
    expect(Array.from(h.entries())).toEqual([['x-alpha', 'a'], ['x-beta', 'b']])
  })

  it('values() yields in alphabetical key order', () => {
    const h = new Headers({ 'c-hdr': 'third', 'a-hdr': 'first', 'b-hdr': 'second' })
    expect(Array.from(h.values())).toEqual(['first', 'second', 'third'])
  })

  it('forEach() iterates in alphabetical order', () => {
    const h = new Headers({ 'z-key': 'z', 'a-key': 'a' })
    const order: string[] = []
    h.forEach((_value, key) => order.push(key))
    expect(order).toEqual(['a-key', 'z-key'])
  })

  it('[Symbol.iterator] yields in alphabetical order', () => {
    const h = new Headers({ delta: '4', alpha: '1', charlie: '3', bravo: '2' })
    const keys: string[] = []
    for (const [key] of h) {
      keys.push(key)
    }
    expect(keys).toEqual(['alpha', 'bravo', 'charlie', 'delta'])
  })
})

describe('Fetch - invalid request headers', () => {
  const invalid: Record<string, string>[] = [
    { 'X-A\r\nX-Injected': '1' },
    { 'bad name': '1' },
    { 'bad:name': '1' },
    { 'X-Bad': 'a\r\nX-Injected: 1' },
    { 'X-Bad': 'a\nb' },
    { 'X-Nul': 'a\u0000b' },
  ]

  it('rejects invalid header names and values with a TypeError', async () => {
    for (const headers of invalid) {
      const error = await rejectionOf(fetch(`${BASE}/headers`, { headers: headers }))
      const name = error instanceof Error ? error.name : String(error)
      expect(`${JSON.stringify(headers)} ${name}`).toBe(`${JSON.stringify(headers)} TypeError`)
    }
  })
})

describe('Fetch - body on GET and HEAD', () => {
  for (const method of ['GET', 'HEAD'] as const) {
    it(`${method} with a body rejects with a TypeError`, async () => {
      const error = await rejectionOf(fetch(`${BASE}/anything`, { method: method, body: 'x' }))
      expect(error).toBeInstanceOf(TypeError)
    })
  }
})

describe('Response - bodyUsed tracking', () => {
  it('bodyUsed is false before consumption', async () => {
    const res = await fetch(`${BASE}/get`)
    expect(res.bodyUsed).toBe(false)
  })

  it('bodyUsed is true after text()', async () => {
    const res = await fetch(`${BASE}/get`)
    await res.text()
    expect(res.bodyUsed).toBe(true)
  })

  it('throws TypeError on re-read after text()', async () => {
    const res = await fetch(`${BASE}/get`)
    await res.text()
    expect(await rejectionOf(res.json())).toBeInstanceOf(TypeError)
  })

  it('bodyUsed is true after json()', async () => {
    const res = await fetch(`${BASE}/get`)
    await res.json()
    expect(res.bodyUsed).toBe(true)
  })

  it('bodyUsed is true after arrayBuffer()', async () => {
    const res = await fetch(`${BASE}/get`)
    await res.arrayBuffer()
    expect(res.bodyUsed).toBe(true)
  })
})

describe('Response - type property', () => {
  it('normal response has type "basic"', async () => {
    const res = await fetch(`${BASE}/get`)
    expect(res.type).toBe('basic')
  })
})

describe('Response - clone()', () => {
  it('clone() before consumption works', async () => {
    const res = await fetch(`${BASE}/get`)
    const cloned = res.clone()
    const text1 = await res.text()
    const text2 = await cloned.text()
    expect(text1).toBe(text2)
  })

  it('clone() after consumption throws TypeError', async () => {
    const res = await fetch(`${BASE}/get`)
    await res.text()
    expect(() => res.clone()).toThrow(TypeError)
  })
})

describe('Fetch - redirect option', () => {
  it('"follow" follows redirect (default)', async () => {
    const res = await fetch(`${BASE}/redirect/1`)
    expect(res.status).toBe(200)
    expect(res.redirected).toBe(true)
  })
})

describe('Response - binary body', () => {
  // PNG files always start with this 8-byte signature.
  const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

  it('arrayBuffer() returns the raw bytes of a binary response', async () => {
    const res = await fetch(`${BASE}/image/png`)
    const bytes = new Uint8Array(await res.arrayBuffer())
    expect(bytes.length).toBeGreaterThan(8)
    expect(Array.from(bytes.slice(0, 8))).toEqual(PNG_SIGNATURE)
  })

  it('arrayBuffer() returns the exact byte count for octet-stream', async () => {
    const res = await fetch(`${BASE}/bytes/256`)
    const buf = await res.arrayBuffer()
    expect(buf.byteLength).toBe(256)
  })

  it('clone() preserves a binary body', async () => {
    const res = await fetch(`${BASE}/image/png`)
    const cloned = res.clone()
    const a = new Uint8Array(await res.arrayBuffer())
    const b = new Uint8Array(await cloned.arrayBuffer())
    expect(a.length).toBe(b.length)
    expect(Array.from(b.slice(0, 8))).toEqual(PNG_SIGNATURE)
  })
})
