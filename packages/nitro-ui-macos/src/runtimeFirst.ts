import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { RolldownMagicString, type Plugin } from 'rolldown'
import { z } from 'zod'

const optionsSchema = z.object({ entry: z.string().min(1) })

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
 */
export function runtimeFirst(entry: string): Plugin {
  const entryPath = realPath(entry)
  return {
    name: 'nitro-ui-macos-runtime-first',
    transform: {
      filter: { moduleType: ['js', 'jsx', 'ts', 'tsx'] },
      handler(code, id) {
        if (realPath(id) !== entryPath) return null
        const output = new RolldownMagicString(code)
        output.prepend("import 'nitro-ui-runtime'\n")
        return { code: output }
      },
    },
  }
}

/** The bundler plugin factory `bundleWorker.ts` lists ahead of the app's own plugins. */
export default function runtimeFirstPlugin(_context: unknown, options: unknown): Plugin {
  return runtimeFirst(optionsSchema.parse(options).entry)
}
