import { labelDevServerLogs, overrideBundlerPlatform } from '#tooling/bundlerOverride'
import { installHermesCompilers } from './hermesCompilers'
import { installServeHost } from './loopbackServer'
import { installStartKeys } from './startKeys'

overrideBundlerPlatform({
  name: 'nitro-ui-windows-bundler-override',
  inlinePlatform: new URL('./inlinePlatform.ts', import.meta.url),
  resolveOptions: new URL('./resolveOptions.ts', import.meta.url),
  directoryVariable: 'NITRO_UI_WINDOWS_BUNDLER_DIRECTORY',
})
installHermesCompilers()
installServeHost()
labelDevServerLogs('windows')
installStartKeys()
