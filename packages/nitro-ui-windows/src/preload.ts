import { overrideBundlerInlinePlatform } from '#tooling/bundlerOverride'
import { installHermesCompilers } from './hermesCompilers'
import { installServeHost } from './loopbackServer'
import { installStartKeys } from './startKeys'

overrideBundlerInlinePlatform({
  name: 'nitro-ui-windows-bundler-override',
  replacement: new URL('./inlinePlatform.ts', import.meta.url),
  targetVariable: 'NITRO_UI_WINDOWS_BUNDLER_INLINE_PLATFORM',
})
installHermesCompilers()
installServeHost()
installStartKeys()
