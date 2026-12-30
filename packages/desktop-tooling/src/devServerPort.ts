export const DEFAULT_DEV_SERVER_PORT = 8081

/**
 * The port `start` serves on: `--port`, else the port of `NITRO_DEV_SERVER_URL` as the CLI's `run` reads it
 * (`parseServerURL`), else 8081. A variable that `run` refuses, or that sends `run` where `start` doesn't serve, is
 * named in a warning (`warn`, for the tests).
 */
export function requestedPort(
  explicitPort: number | undefined,
  envURL: string | undefined,
  parseServerURL: (url: string) => URL,
  warn: (message: string) => void = (message) => console.warn(message),
): number {
  if (explicitPort !== undefined) return explicitPort
  if (envURL === undefined || envURL === '') return DEFAULT_DEV_SERVER_PORT
  let url: URL
  try {
    url = parseServerURL(envURL)
  } catch (error) {
    warn(
      `\`run\` refuses NITRO_DEV_SERVER_URL: ${error instanceof Error ? error.message : String(error)} ` +
        `\`start\` serves on port ${DEFAULT_DEV_SERVER_PORT}; fix or unset the variable, or pass --port and --server.`,
    )
    return DEFAULT_DEV_SERVER_PORT
  }
  if (url.port !== '' && url.port !== '0') {
    if (url.protocol === 'https:') {
      warn(
        `NITRO_DEV_SERVER_URL is ${url.origin}, but \`start\` serves plain http on port ${url.port}, so \`run\` can't reach it there. ` +
          'Use http in the variable, or pass --server to `run`.',
      )
    }
    return Number(url.port)
  }
  // `new URL` drops the scheme's own port (80, 443), and NitroUI's dev server doesn't take an address without one.
  warn(
    `NITRO_DEV_SERVER_URL is ${url.origin}, which has no port \`start\` can use. It serves on port ${DEFAULT_DEV_SERVER_PORT}, ` +
      `while \`run\` looks for it at ${url.origin}; add a port to the variable, or pass --port and --server.`,
  )
  return DEFAULT_DEV_SERVER_PORT
}

type Listen = (hostname: string, port: number) => { stop(closeActiveConnections?: boolean): void }

const listenOn: Listen = (hostname, port) => Bun.listen({ hostname: hostname, port: port, socket: { data() {} } })

/**
 * Fails when something on this computer already listens on `port` on one of `hosts`, or on ::1, where `localhost` may
 * go first, so `--server http://localhost:<port>` would reach the other server. `deniedMessage` replaces the message
 * for a port the system doesn't let this process take (EACCES), and `listen` is for the tests.
 */
export async function assertPortAvailable(
  port: number,
  options: { hosts: readonly string[]; deniedMessage?: string; listen?: Listen },
): Promise<void> {
  const { hosts, listen = listenOn } = options
  const deniedMessage =
    options.deniedMessage ?? `No permission to listen on port ${port}. Pass \`--port <port>\` with ${port < 1024 ? 'a port from 1024 up' : 'another port'}.`
  const inUse = () => new Error(`Port ${port} is already in use. Stop the process using it or pass \`--port <port>\`.`)
  for (const hostname of [...hosts, '::1']) {
    let listener: ReturnType<Listen> | undefined
    try {
      listener = listen(hostname, port)
    } catch (error) {
      const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : ''
      const message = error instanceof Error ? error.message : String(error)
      if (code === 'EADDRINUSE' || message.includes('EADDRINUSE') || message.toLowerCase().includes('in use')) throw inUse()
      if (code === 'EACCES') throw new Error(deniedMessage)
      // Bun may say no more than "Failed to listen", whatever the cause. On ::1 the other cause is a computer without
      // IPv6: told apart by whether ::1 takes any port at all.
      if (hostname === '::1') {
        let any: ReturnType<Listen> | undefined
        try {
          any = listen(hostname, 0)
        } catch {
          continue
        } finally {
          any?.stop(true)
        }
        throw inUse()
      }
      if (code === '' && message.includes('Failed to listen')) throw inUse()
      throw error
    } finally {
      listener?.stop(true)
    }
  }
}
