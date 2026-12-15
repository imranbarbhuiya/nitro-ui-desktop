import type { Plugin } from 'rolldown'
import { runtimeFirst, runtimeFirstOptionsSchema } from '#tooling/runtimeFirst'
import { packageRoot } from './packageDirectory'

/**
 * The bundler plugin factory `bundleWorker.ts` lists ahead of the app's own plugins: it makes the bundle run
 * `nitro-ui-runtime` before anything else the entry imports (see `runtimeFirst` in the shared tooling). Windows has no
 * dev server, so every Windows bundle, Debug and Release, needs it.
 */
export default function runtimeFirstPlugin(_context: unknown, options: unknown): Plugin {
  const { entry, root } = runtimeFirstOptionsSchema.parse(options)
  return runtimeFirst(entry, root, packageRoot(), 'nitro-ui-windows-runtime-first')
}
