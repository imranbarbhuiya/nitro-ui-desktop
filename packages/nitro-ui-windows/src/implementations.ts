/**
 * Implementation classes nitro-ui-windows provides, by C++ library. The stub generator writes a throwing class for every
 * other implementation the generated bindings reference.
 *
 * NitroUICore: the five in native/nitro-ui-core, plus upstream's portable C++ URL classes (Sources/NitroUIURL). The
 * renderer's WinUI 3 views come in a later preview; until then every renderer class throws.
 */
export const WINDOWS_IMPLEMENTATIONS: Readonly<Record<string, readonly string[]>> = {
  NitroUICore: [
    'HybridAnimationFrameScheduler',
    'HybridLogger',
    'HybridNativeURL',
    'HybridNativeURLSearchParams',
    'HybridPerformance',
    'HybridPlatform',
    'HybridTimers',
  ],
}

/** The headers of the classes above that live in this package's native/ directory, by library. */
export const NATIVE_IMPLEMENTATION_DIRECTORIES: Readonly<Record<string, string>> = {
  NitroUICore: 'nitro-ui-core/include/NitroUICore',
}

/** Implementations that come from the upstream package instead of native/. */
export const UPSTREAM_IMPLEMENTATIONS = new Set(['HybridNativeURL', 'HybridNativeURLSearchParams'])

export function handWrittenClasses(lib: string): Set<string> {
  return new Set(WINDOWS_IMPLEMENTATIONS[lib] ?? [])
}
