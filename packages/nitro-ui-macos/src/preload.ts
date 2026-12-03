import { readFileSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { plugin } from 'bun'

const inlinePlatformPattern = /(?:^|[\\/])(?:nitro-ui-bundler|packages[\\/]bundler)[\\/]src[\\/]inlinePlatform\.ts$/
const replacementURL = new URL('./inlinePlatform.ts', import.meta.url).href
const replacementPath = resolve(import.meta.dir, 'inlinePlatform.ts')

function matchesBundlerInlinePlatform(filePath: string): boolean {
  const normalized = resolve(filePath)
  if (normalized === replacementPath) return false
  if (inlinePlatformPattern.test(normalized)) return true
  const explicitTarget = process.env.NITRO_UI_MACOS_BUNDLER_INLINE_PLATFORM
  if (explicitTarget !== undefined && explicitTarget !== '') {
    try {
      if (realpathSync(normalized) === realpathSync(explicitTarget)) return true
    } catch {
      if (normalized === resolve(explicitTarget)) return true
    }
  }
  return false
}

plugin({
  name: 'nitro-ui-macos-bundler-override',
  setup(build) {
    build.onLoad({ filter: /inlinePlatform\.ts$/ }, (args) => {
      if (matchesBundlerInlinePlatform(args.path) === false) {
        return {
          contents: readFileSync(args.path, 'utf8'),
          loader: 'ts',
        }
      }
      return {
        contents: `export { inlinePlatform, type BundlePlatform } from ${JSON.stringify(replacementURL)}\n`,
        loader: 'ts',
      }
    })
  },
})
