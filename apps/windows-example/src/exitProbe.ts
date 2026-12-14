import { Application } from 'nitro-ui-renderer'

/**
 * The dev loop test's exit mode (scripts/devLoopTest.ts): NITRO_WINDOWS_EXIT_PROBE is "<code> [where]", and the app's
 * native probe (windows/native/ExitProbe.cpp) exits there. At "top" (the default) it exits from inside this call, while
 * the bundle's top level runs and before the root window exists; at "throw" it does so and then throws. At "reload"
 * this call asks for a reload, and the old runtime's teardown queues the exit; at "hook" the teardown exits itself, at
 * "hookthrow" it does so and a later teardown hook throws, and at "hookfail" it does so in a reload whose download
 * fails. At "root", exitInRootCallbackIfAsked exits from inside the
 * root callback, before the window it makes is shown; at "started" the probe exits from an onStarted hook, before the
 * bundle runs, and at "launched" from an onLaunched hook. Without the variable, and in a Release build (which has no
 * probe), nothing happens.
 */
interface ExitProbeClass {
  requestedCode(): number
  requestedWhere(): string
  exit(code: number): void
  exitAtReloadTeardown(code: number): boolean
  exitInReloadTeardown(code: number): boolean
  exitInReloadTeardownThenThrow(code: number): boolean
  exitInFailedReloadTeardown(code: number): boolean
}

/** The host's proxy, through a view of only what is used here: the app does not depend on nitro-core's types. */
interface HybridClassProxy {
  getHybridClass(name: string): unknown
}

/** The native probe, or undefined in a Release build: ExitProbe.cpp is Debug only (NITRO_WINDOWS_DEV_TOOLS). */
function exitProbe(): ExitProbeClass | undefined {
  const proxy = (globalThis as unknown as { NitroModulesProxy?: HybridClassProxy }).NitroModulesProxy
  if (proxy === undefined) throw new Error('[exitProbe] the host installed no NitroModulesProxy')
  try {
    return (proxy.getHybridClass('example.ExitProbe') as ExitProbeClass | undefined) ?? undefined
  } catch {
    return undefined
  }
}

export function exitIfAsked(): void {
  const probe = exitProbe()
  if (probe === undefined) return
  const code = probe.requestedCode()
  if (code === 0) return
  switch (probe.requestedWhere()) {
    case 'top':
      probe.exit(code)
      // The exit is queued after this call: the bundle goes on to its end, and the host shows no window.
      console.info('[exitProbe] the bundle runs on after AppHost::exit')
      return
    case 'throw':
      // Code after the call fails: the exit's code stands, and no launch error is reported.
      probe.exit(code)
      throw new Error('[exitProbe] the bundle throws after AppHost::exit')
    case 'reload':
      // The reload runs after this bundle launched; a second run of the bundle only prints that it ran.
      if (probe.exitAtReloadTeardown(code)) Application.reloadRuntime()
      return
    case 'hook':
      // The same reload, and the exit comes from inside its teardown.
      if (probe.exitInReloadTeardown(code)) Application.reloadRuntime()
      return
    case 'hookthrow':
      // The same, and a teardown hook added after the exiting one throws.
      if (probe.exitInReloadTeardownThenThrow(code)) Application.reloadRuntime()
      return
    case 'hookfail':
      // The same, in a reload to a server that is not there: the dev loader's teardown for the failed load exits.
      if (probe.exitInFailedReloadTeardown(code)) Application.reloadRuntime()
      return
    case 'started':
    case 'root':
    case 'launched':
      // The native probe exits from an onStarted hook (and no bundle runs) or an onLaunched hook, or
      // exitInRootCallbackIfAsked does.
      return
    default:
      throw new Error(`[exitProbe] NITRO_WINDOWS_EXIT_PROBE names no place the probe knows: ${probe.requestedWhere()}`)
  }
}

/** At "root": exits from inside `Application.registerRoot`'s callback, which goes on to make its window. */
export function exitInRootCallbackIfAsked(): void {
  const probe = exitProbe()
  if (probe === undefined) return
  const code = probe.requestedCode()
  if (code !== 0 && probe.requestedWhere() === 'root') probe.exit(code)
}
