/**
 * The entry imports this module ahead of `nitro-ui-runtime`, and the self-test reads what it found. The runtime's
 * globals have to be there already: the Windows bundle is built without a dev server, so modules run in import order.
 */
declare global {
  var __nitroEarlyGlobals: string | undefined
}

console.info('[earlyGlobals] evaluated ahead of nitro-ui-runtime')
globalThis.__nitroEarlyGlobals = [typeof console, typeof setTimeout, typeof fetch].join(',')

export {}
