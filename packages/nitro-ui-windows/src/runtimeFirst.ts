import type { Plugin } from 'rolldown'
import { runtimeFirst, runtimeFirstOptionsSchema } from '#tooling/runtimeFirst'
import { packageRoot } from './packageDirectory'

/**
 * The bundler plugin factory the build's bundle worker lists ahead of the app's own plugins: it makes the bundle run
 * `nitro-ui-runtime` before anything else the entry imports (see `runtimeFirst` in the shared tooling). With a dev
 * server the dev client does that; a bundle built without one, Debug or Release, needs the plugin.
 */
export default function runtimeFirstPlugin(_context: unknown, options: unknown): Plugin {
  const { entry, root } = runtimeFirstOptionsSchema.parse(options)
  return runtimeFirst(entry, root, packageRoot(), 'nitro-ui-windows-runtime-first')
}
