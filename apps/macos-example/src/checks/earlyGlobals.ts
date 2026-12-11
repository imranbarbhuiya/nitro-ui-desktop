/**
 * The entry imports this module ahead of `nitro-ui-runtime`, and the self-test reads what it found. The runtime's
 * globals have to be there already, in a bundle built without the dev server as much as with it.
 */
declare global {
  var __nitroEarlyGlobals: string | undefined
}

globalThis.__nitroEarlyGlobals = [typeof console, typeof setTimeout, typeof fetch].join(',')

export {}
