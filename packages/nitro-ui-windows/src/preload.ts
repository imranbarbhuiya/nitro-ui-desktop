import { overrideBundlerInlinePlatform } from '#tooling/bundlerOverride'

overrideBundlerInlinePlatform({
  name: 'nitro-ui-windows-bundler-override',
  replacement: new URL('./inlinePlatform.ts', import.meta.url),
  targetVariable: 'NITRO_UI_WINDOWS_BUNDLER_INLINE_PLATFORM',
})
