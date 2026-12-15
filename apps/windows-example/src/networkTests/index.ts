// The networking tests, ported from nitro-ui's harness suite, and what the native self-test runs: the whole suite against
// test-server/server.ts, and requests, streams and sockets left open for a reload or the exit to cancel.
import { WebSocket } from 'nitro-networking'
import { probeState } from '../probeState'
import { declaredTestCount, runAll } from './harness'
import { BASE, configureTestServer, WS_BASE } from './testServer'
// Each module declares its tests when imported.
import './fetch.test'
import './fetch-api-compliance.test'
import './binary-bodies.test'
import './streaming.test'
import './websocket.test'

const oneLine = (text: string) => text.replace(/[\t\r\n]+/g, ' ')

/** Runs every test once, recording each result in `probeState.network` as it finishes. */
export function runNetworkTests(port: number, rawHeadersPort: number): void {
  const network = probeState.network
  if (network.running) return
  configureTestServer(port, rawHeadersPort)
  network.running = true
  network.total = declaredTestCount()
  network.results = ''
  network.completed = 0
  network.done = false
  runAll((result) => {
    network.completed++
    network.results += `${result.passed ? 'PASS' : 'FAIL'}\t${result.milliseconds}\t${oneLine(result.name)}\t${oneLine(result.detail)}\n`
  })
    .catch((error: unknown) => {
      network.results += `FAIL\t0\tthe networking suite runs\t${oneLine(String(error))}\n`
    })
    .finally(() => {
      network.running = false
      network.done = true
    })
}

/**
 * Starts a slow request, a stream with one chunk read, and an open socket, tagged `inflight-<tag>-fetch`, `-stream` and
 * `-socket` for the server's /aborted endpoint, and leaves them running for a reload or the exit to cancel.
 */
export function startInFlightNetworking(port: number, rawHeadersPort: number, tag: number): void {
  configureTestServer(port, rawHeadersPort)
  const network = probeState.network
  const id = (kind: string) => `inflight-${tag}-${kind}`
  const states: Record<string, string> = { fetch: 'pending', stream: 'pending', socket: 'pending' }
  const publish = () => {
    network.inFlight = Object.entries(states)
      .map(([kind, state]) => `${kind}:${state}`)
      .join(',')
  }
  publish()
  fetch(`${BASE}/delay/60?id=${id('fetch')}`).then(
    () => {
      states.fetch = 'resolved'
      publish()
    },
    (error: unknown) => {
      states.fetch = `rejected ${oneLine(String(error))}`
      publish()
    },
  )
  fetch(`${BASE}/drip?count=1000&interval=100&id=${id('stream')}`)
    .then((response) => {
      const reader = response.body?.getReader()
      if (reader === undefined) throw new Error('no body')
      return reader.read()
    })
    .then(
      () => {
        states.stream = 'reading'
        publish()
      },
      (error: unknown) => {
        states.stream = `rejected ${oneLine(String(error))}`
        publish()
      },
    )
  const socket = new WebSocket(`${WS_BASE}/ws/echo?id=${id('socket')}`)
  socket.addOnOpenedListener(() => {
    states.socket = 'open'
    publish()
  })
  socket.addOnErrorListener((error) => {
    states.socket = `error ${oneLine(error.message)}`
    publish()
  })
  // Keeps the socket from being collected while it is meant to stay open.
  inFlightSockets.push(socket)
}

const inFlightSockets: WebSocket[] = []
