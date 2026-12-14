/** Set by `start` for the dev server it spawns: the address its HTTP server listens on. */
export const SERVE_HOST_VARIABLE = 'NITRO_UI_WINDOWS_SERVE_HOST'

/**
 * Makes `Bun.serve` listen on `hostname` when the caller names no address. The NitroUI dev server listens on every
 * interface (Bun's default), which on Windows asks the user to let bun.exe through the firewall and serves the app's
 * source to the network; the Windows app only ever connects from this PC.
 */
export function serveOnHost(hostname: string, bun: { serve: typeof Bun.serve } = Bun): void {
  const serve = bun.serve
  const onHost = ((options: Parameters<typeof Bun.serve>[0]) => {
    const withHost = 'hostname' in options && options.hostname !== undefined ? options : { ...options, hostname: hostname }
    return serve.call(bun, withHost as Parameters<typeof Bun.serve>[0])
  }) as typeof Bun.serve
  bun.serve = onHost
}

/** Applies `start`'s address to this process's `Bun.serve`, once. Does nothing in any other process. */
export function installServeHost(): void {
  const hostname = process.env[SERVE_HOST_VARIABLE]
  delete process.env[SERVE_HOST_VARIABLE]
  if (hostname === undefined || hostname === '') return
  serveOnHost(hostname)
}
