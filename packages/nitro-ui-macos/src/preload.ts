import { labelDevServerLogs, overrideBundlerPlatform } from '#tooling/bundlerOverride'
import { installStartKeys } from './startKeys'

overrideBundlerPlatform({
  name: 'nitro-ui-macos-bundler-override',
  inlinePlatform: new URL('./inlinePlatform.ts', import.meta.url),
  resolveOptions: new URL('./resolveOptions.ts', import.meta.url),
  directoryVariable: 'NITRO_UI_MACOS_BUNDLER_DIRECTORY',
})
labelDevServerLogs('macos')
installStartKeys()
