import { overrideBundlerInlinePlatform } from '#tooling/bundlerOverride'

overrideBundlerInlinePlatform({
  name: 'nitro-ui-macos-bundler-override',
  replacement: new URL('./inlinePlatform.ts', import.meta.url),
  targetVariable: 'NITRO_UI_MACOS_BUNDLER_INLINE_PLATFORM',
})
