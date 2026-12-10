import { readFileSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { plugin } from 'bun'

const inlinePlatformPattern = /(?:^|[\\/])(?:nitro-ui-bundler|packages[\\/]bundler)[\\/]src[\\/]inlinePlatform\.ts$/

export interface BundlerOverrideOptions {
  /** The Bun plugin's name. */
  name: string
  /** The CLI's module that exports `inlinePlatform` and `BundlePlatform` in place of the bundler's. */
  replacement: URL
  /** An environment variable that can name the bundler's `inlinePlatform.ts` when its path doesn't match the usual layout. */
  targetVariable: string
}

/**
 * Registers a Bun plugin that swaps the installed `nitro-ui-bundler`'s `inlinePlatform.ts` for `replacement`, so the
 * bundler inlines `Platform` for a desktop platform without forking it. Call it from a module passed to `bun --preload`.
 */
export function overrideBundlerInlinePlatform(options: BundlerOverrideOptions): void {
  const replacementURL = options.replacement.href
  const replacementPath = fileURLToPath(options.replacement)

  function matchesBundlerInlinePlatform(filePath: string): boolean {
    const normalized = resolve(filePath)
    if (normalized === replacementPath) return false
    if (inlinePlatformPattern.test(normalized)) return true
    const explicitTarget = process.env[options.targetVariable]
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
    name: options.name,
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
}
