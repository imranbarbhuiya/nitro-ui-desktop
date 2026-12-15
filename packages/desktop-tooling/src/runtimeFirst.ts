import { realpathSync } from 'node:fs'
import { extname, isAbsolute, join, resolve } from 'node:path'
import { RolldownMagicString, type Plugin } from 'rolldown'
import { z } from 'zod'
import { packageDirectory, resolutionRoots } from './packageDirectory'

const RUNTIME = 'nitro-ui-runtime'

/** The options a CLI's bundle worker passes to its runtime-first plugin module: the app's entry and root. */
export const runtimeFirstOptionsSchema = z.object({ entry: z.string().min(1), root: z.string().min(1) })

/**
 * The path as the file system names it. On Windows this also expands 8.3 short names (`RUNNER~1`), so two spellings of
 * one file compare equal.
 */
function realPath(path: string): string {
  const absolute = resolve(path)
  try {
    return realpathSync.native(absolute)
  } catch {
    return absolute
  }
}

/** Whether `a` and `b` name the same file. Windows paths compare without regard to case. */
function samePath(a: string, b: string): boolean {
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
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
 * entry then cannot resolve it, so the import falls back to the copy the app's NitroUI packages use (resolved from
 * `root`, those packages, then `cliDirectory`).
 */
export function runtimeFirst(entry: string, root: string, cliDirectory: string, name: string): Plugin {
  const entryPath = realPath(entry)
  let sawEntry = false
  return {
    name: name,
    resolveId: {
      filter: { id: /^nitro-ui-runtime$/ },
      async handler(source, importer, options) {
        let resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
        if (resolved === null) {
          const anchor = join(packageDirectory(RUNTIME, resolutionRoots(root, cliDirectory)), 'package.json')
          resolved = await this.resolve(source, anchor, { ...options, skipSelf: true })
        }
        // The bundler tells modules apart by path. One file can have two spellings (on Windows an 8.3 short name such as
        // `RUNNER~1` and the long name a link resolves to), and the runtime must not run twice: use the canonical one.
        if (resolved === null || resolved.external === true || !isAbsolute(resolved.id)) return resolved
        return { ...resolved, id: realPath(resolved.id) }
      },
    },
    transform: {
      filter: { moduleType: ['js', 'jsx', 'ts', 'tsx'] },
      handler(code, id) {
        if (!samePath(id, entryPath) && !samePath(realPath(id), entryPath)) return null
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
