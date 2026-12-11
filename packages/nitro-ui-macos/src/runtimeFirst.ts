import { realpathSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { RolldownMagicString, type Plugin } from 'rolldown'
import { z } from 'zod'
import { packageDirectory } from '#tooling/packageDirectory'
import { resolutionRoots } from './packageDirectory'

const RUNTIME = 'nitro-ui-runtime'
const optionsSchema = z.object({ entry: z.string().min(1), root: z.string().min(1) })

function realPath(path: string): string {
  const absolute = resolve(path)
  try {
    return realpathSync(absolute)
  } catch {
    return absolute
  }
}

/**
 * Makes the bundle run `nitro-ui-runtime` before anything else the entry imports.
 *
 * `nitro-ui-runtime` installs `console`, the timers, `fetch` and the other globals. With a dev server the dev client
 * runs it before the app bundle, so a module the entry imports ahead of `nitro-ui-runtime` still finds them. A bundle
 * built without the dev server runs modules in import order, where that module would run first and crash with
 * `Property 'console' doesn't exist`. An entry that already imports `nitro-ui-runtime` first is unchanged in effect:
 * the runtime still runs once.
 *
 * The app at `root` need not depend on `nitro-ui-runtime` itself. Under an isolated install (pnpm, Bun isolated) the
 * entry then cannot resolve it, so the import falls back to the copy the app's NitroUI packages use.
 */
export function runtimeFirst(entry: string, root: string): Plugin {
  const entryPath = realPath(entry)
  let sawEntry = false
  return {
    name: 'nitro-ui-macos-runtime-first',
    resolveId: {
      filter: { id: /^nitro-ui-runtime$/ },
      async handler(source, importer, options) {
        const direct = await this.resolve(source, importer, { ...options, skipSelf: true })
        if (direct !== null) return direct
        const anchor = join(packageDirectory(RUNTIME, resolutionRoots(root)), 'package.json')
        return this.resolve(source, anchor, { ...options, skipSelf: true })
      },
    },
    transform: {
      filter: { moduleType: ['js', 'jsx', 'ts', 'tsx'] },
      handler(code, id) {
        if (id !== entryPath && realPath(id) !== entryPath) return null
        sawEntry = true
        // A CommonJS entry cannot hold an import statement, and nothing in it runs ahead of its own first line.
        const extension = extname(id)
        if (extension === '.cjs' || extension === '.cts') return null
        const output = new RolldownMagicString(code)
        const statement = `import '${RUNTIME}'\n`
        if (code.startsWith('#!')) {
          // A hashbang is only valid as the file's first line.
          const lineEnd = code.indexOf('\n')
          if (lineEnd === -1) output.append(`\n${statement}`)
          else output.appendRight(lineEnd + 1, statement)
        } else {
          output.prepend(statement)
        }
        return { code: output }
      },
    },
    buildEnd(error) {
      if (error !== undefined || sawEntry) return
      this.warn(
        `${entryPath} was never bundled as a module, so \`${RUNTIME}\` is not forced to run first. ` +
          `Import \`${RUNTIME}\` first in the entry if another bundler plugin replaces it.`,
      )
    },
  }
}

/** The bundler plugin factory `bundleWorker.ts` lists ahead of the app's own plugins. */
export default function runtimeFirstPlugin(_context: unknown, options: unknown): Plugin {
  const { entry, root } = optionsSchema.parse(options)
  return runtimeFirst(entry, root)
}
