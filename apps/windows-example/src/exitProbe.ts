/**
 * The dev loop test's exit mode (scripts/devLoopTest.ts): with NITRO_WINDOWS_EXIT_PROBE=<code> set, the app's native
 * probe (windows/native/ExitProbe.cpp) exits from inside this call, while the bundle's top level runs and before the
 * root window exists. Without it, nothing happens.
 */
interface ExitProbeClass {
  requestedCode(): number
  exit(code: number): void
}

/** The host's proxy, through a view of only what is used here: the app does not depend on nitro-core's types. */
interface HybridClassProxy {
  getHybridClass(name: string): unknown
}

export function exitIfAsked(): void {
  const proxy = (globalThis as unknown as { NitroModulesProxy?: HybridClassProxy }).NitroModulesProxy
  if (proxy === undefined) throw new Error('[exitProbe] the host installed no NitroModulesProxy')
  const probe = proxy.getHybridClass('example.ExitProbe') as ExitProbeClass
  const code = probe.requestedCode()
  if (code === 0) return
  probe.exit(code)
  // The exit is queued after this call: the bundle goes on to its end, and the host shows no window.
  console.info('[exitProbe] the bundle runs on after AppHost::exit')
}
