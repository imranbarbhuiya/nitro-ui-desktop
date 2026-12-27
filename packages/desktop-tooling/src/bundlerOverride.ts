import { readFileSync, realpathSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { plugin } from 'bun'

const bundlerSourcePattern = /(?:^|[\\/])(?:nitro-ui-bundler|packages[\\/]bundler)[\\/]src[\\/](?:inlinePlatform|resolveOptions)\.ts$/

export interface BundlerOverrideOptions {
  /** The Bun plugin's name. */
  name: string
  /** The CLI's module that exports `inlinePlatform` and `BundlePlatform` in place of the bundler's `inlinePlatform.ts`. */
  inlinePlatform: URL
  /** The CLI's module that exports `resolveOptions` in place of the bundler's `resolveOptions.ts`. */
  resolveOptions: URL
  /** An environment variable that can name the bundler's directory when its path doesn't match the usual layout. */
  directoryVariable: string
}

/**
 * Registers a Bun plugin that swaps two modules of the installed `nitro-ui-bundler` for the CLI's own, so the bundler
 * inlines `Platform` and picks platform files (`Panel.macos.tsx`) for a desktop platform without forking it. Call it
 * from a module passed to `bun --preload`.
 */
export function overrideBundlerPlatform(options: BundlerOverrideOptions): void {
  const replacements = new Map([
    ['inlinePlatform.ts', { url: options.inlinePlatform.href, exports: 'inlinePlatform, type BundlePlatform' }],
    ['resolveOptions.ts', { url: options.resolveOptions.href, exports: 'resolveOptions' }],
  ])
  const ownModules = new Set([fileURLToPath(options.inlinePlatform), fileURLToPath(options.resolveOptions)])

  function isBundlerSource(filePath: string): boolean {
    const normalized = resolve(filePath)
    if (ownModules.has(normalized)) return false
    if (bundlerSourcePattern.test(normalized)) return true
    const directory = process.env[options.directoryVariable]
    if (directory === undefined || directory === '') return false
    const expected = join(directory, 'src', basename(normalized))
    try {
      return realpathSync(normalized) === realpathSync(expected)
    } catch {
      return normalized === resolve(expected)
    }
  }

  plugin({
    name: options.name,
    setup(build) {
      build.onLoad({ filter: /(?:inlinePlatform|resolveOptions)\.ts$/ }, (args) => {
        const replacement = replacements.get(basename(args.path))
        if (replacement === undefined || isBundlerSource(args.path) === false) {
          return { contents: readFileSync(args.path, 'utf8'), loader: 'ts' }
        }
        return { contents: `export { ${replacement.exports} } from ${JSON.stringify(replacement.url)}\n`, loader: 'ts' }
      })
    },
  })
}

/**
 * Names the desktop platform in the JS console lines the dev server prints. The app connects to it as an iOS app, so
 * it would print them as `[JS ios]`.
 */
export function labelDevServerLogs(desktop: string): void {
  const log = console.log
  console.log = function labelledLog(first: unknown, ...rest: unknown[]): void {
    const line = typeof first === 'string' && first.startsWith('[JS ios] ') ? `[JS ${desktop}] ${first.slice('[JS ios] '.length)}` : first
    log(line, ...rest)
  }
}
