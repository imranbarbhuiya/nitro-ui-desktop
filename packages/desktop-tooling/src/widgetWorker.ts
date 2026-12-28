import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'

const bundlerPluginEntrySchema = z.union([z.string().min(1), z.tuple([z.string().min(1), z.unknown()])])

const widgetOptionsSchema = z.object({
  target: z.literal('widget'),
  platform: z.literal('ios'),
  reactCompiler: z.boolean(),
  jsxImportSource: z.string(),
  appPlugins: z.object({ root: z.string(), entries: z.array(bundlerPluginEntrySchema) }),
  envFile: z.string().optional(),
  mode: z.enum(['development', 'production']).optional(),
})
const bundlerSchema = z.object({
  bundle: z.function({ input: z.tuple([z.string(), z.string().optional(), widgetOptionsSchema]), output: z.unknown() }),
})
const releaseSchema = z.object({
  bundleReleaseWithOptions: z.function({ input: z.tuple([z.string(), z.string(), widgetOptionsSchema]), output: z.unknown() }),
})
const outputSchema = z.object({ output: z.array(z.object({ moduleIds: z.array(z.string()).optional() })) })

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    bundler: { type: 'string' },
    root: { type: 'string' },
    entry: { type: 'string' },
    plugins: { type: 'string' },
    output: { type: 'string' },
    release: { type: 'boolean', default: false },
    reached: { type: 'string' },
    'env-file': { type: 'string' },
  },
})
const { bundler, root, entry, plugins, output, reached } = values
if (bundler === undefined || root === undefined || entry === undefined || plugins === undefined || (output === undefined) === (reached === undefined)) {
  throw new Error('widgetWorker requires --bundler, --root, --entry, --plugins, and either --output or --reached.')
}

// Widgets have their own JSX and no React, but run the app's bundler plugins.
const options = {
  target: 'widget' as const,
  platform: 'ios' as const,
  reactCompiler: false,
  jsxImportSource: 'nitro-ui-widgets',
  appPlugins: { root: root, entries: z.array(bundlerPluginEntrySchema).parse(JSON.parse(plugins)) },
  envFile: values['env-file'],
}
const { bundle } = bundlerSchema.parse(await import(join(bundler, 'src/bundle.ts')))
if (reached !== undefined) {
  // `__DEV__` and the public environment can make Debug and Release import different modules, and one native target serves both.
  const ids = new Set<string>()
  for (const mode of ['development', 'production'] as const) {
    const result = outputSchema.parse(await bundle(entry, undefined, { ...options, mode: mode }))
    for (const id of result.output.flatMap((chunk) => chunk.moduleIds ?? [])) {
      if (id.startsWith('\0') === false) ids.add(id)
    }
  }
  await writeFile(reached, JSON.stringify([...ids].sort(), undefined, 2))
} else if (output !== undefined) {
  if (values.release) {
    const { bundleReleaseWithOptions } = releaseSchema.parse(await import(join(bundler, 'src/release.ts')))
    await bundleReleaseWithOptions(entry, output, options)
  } else {
    await bundle(entry, output, { ...options, mode: 'development' })
  }
}
