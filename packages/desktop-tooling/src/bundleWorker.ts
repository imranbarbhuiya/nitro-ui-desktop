import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { bundlerPluginEntrySchema, type BundlerPluginEntry } from './appConfig'

const appPluginsSchema = z.object({
  root: z.string(),
  entries: z.array(bundlerPluginEntrySchema),
})

const bundlerModuleSchema = z.object({
  bundle: z.function({
    input: z.tuple([
      z.string(),
      z.string(),
      z.object({
        mode: z.enum(['development', 'production']),
        platform: z.enum(['ios', 'android']),
        assetCatalog: z.string(),
        reactCompiler: z.boolean(),
        appPlugins: appPluginsSchema,
        envFile: z.string().optional(),
      }),
    ]),
    output: z.unknown(),
  }),
})

const releaseModuleSchema = z.object({
  bundleStaticFramework: z.function({
    input: z.tuple([
      z.string(),
      z.string(),
      z.string(),
      z.string(),
      z.enum(['ios', 'android']),
      z.boolean(),
      appPluginsSchema,
      z.string(),
      z.string().optional(),
    ]),
    output: z.unknown(),
  }),
})

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    bundler: { type: 'string' },
    'runtime-first': { type: 'string' },
    mode: { type: 'string' },
    entry: { type: 'string' },
    output: { type: 'string' },
    'asset-catalog': { type: 'string' },
    'framework-source': { type: 'string' },
    'sourcemap-output': { type: 'string' },
    'react-compiler': { type: 'string' },
    root: { type: 'string' },
    plugins: { type: 'string' },
    'env-file': { type: 'string' },
  },
})

const bundlerDir = values.bundler
const runtimeFirst = values['runtime-first']
const mode = values.mode
const entry = values.entry
const output = values.output
const assetCatalog = values['asset-catalog']
const frameworkSource = values['framework-source']
const sourceMapOutput = values['sourcemap-output']
const reactCompiler = values['react-compiler'] !== 'false'
const root = values.root
const plugins = values.plugins
const envFile = values['env-file']

if (
  bundlerDir === undefined || runtimeFirst === undefined || mode === undefined || entry === undefined || output === undefined ||
  assetCatalog === undefined || root === undefined || plugins === undefined
) {
  throw new Error('bundleWorker requires --bundler, --runtime-first, --mode, --entry, --output, --asset-catalog, --root, and --plugins.')
}
// The bundler runs these before NitroUI's own plugins: the CLI's runtimeFirst.ts, then the app's bundler plugins from app.json.
const runtimeFirstPlugin: BundlerPluginEntry = [runtimeFirst, { entry: entry, root: root }]
const appPlugins = { root: root, entries: [runtimeFirstPlugin, ...z.array(bundlerPluginEntrySchema).parse(JSON.parse(plugins))] }

if (mode === 'release') {
  if (frameworkSource === undefined || sourceMapOutput === undefined) {
    throw new Error('bundleWorker in release mode requires --framework-source and --sourcemap-output.')
  }
  const releaseEntry = join(bundlerDir, 'src/release.ts')
  const imported: unknown = await import(releaseEntry)
  const releaseApi = releaseModuleSchema.parse(imported)
  await releaseApi.bundleStaticFramework(entry, output, frameworkSource, assetCatalog, 'ios', reactCompiler, appPlugins, sourceMapOutput, envFile)
} else if (mode === 'debug') {
  const bundleEntry = join(bundlerDir, 'src/bundle.ts')
  const imported: unknown = await import(bundleEntry)
  const bundleApi = bundlerModuleSchema.parse(imported)
  await bundleApi.bundle(entry, output, {
    mode: 'development',
    platform: 'ios',
    assetCatalog: assetCatalog,
    reactCompiler: reactCompiler,
    appPlugins: appPlugins,
    envFile: envFile,
  })
} else {
  throw new Error(`Unsupported bundleWorker mode: ${mode}`)
}
