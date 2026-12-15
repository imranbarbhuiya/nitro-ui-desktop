// The addresses of test-server/server.ts, which the native self-test starts on free loopback ports and passes in through
// `configureTestServer` before the tests run. Upstream's testServer.ts has fixed ports; these are live bindings instead.
export let BASE = 'http://127.0.0.1:0'
/** The server's second listener, for responses whose headers Bun.serve rewrites. */
export let RAW_HEADERS_BASE = 'http://127.0.0.1:0'
export let WS_BASE = 'ws://127.0.0.1:0'

export function configureTestServer(port: number, rawHeadersPort: number): void {
  BASE = `http://127.0.0.1:${port}`
  RAW_HEADERS_BASE = `http://127.0.0.1:${rawHeadersPort}`
  WS_BASE = `ws://127.0.0.1:${port}`
}

/** Returns what a promise rejected with. Fails if it resolves. */
export async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error
  }
  throw new Error('Expected the promise to reject, but it resolved.')
}
