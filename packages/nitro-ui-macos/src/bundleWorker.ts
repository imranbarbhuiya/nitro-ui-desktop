import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'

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
    ]),
    output: z.unknown(),
  }),
})

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    bundler: { type: 'string' },
    mode: { type: 'string' },
    entry: { type: 'string' },
    output: { type: 'string' },
    'asset-catalog': { type: 'string' },
    'framework-source': { type: 'string' },
    'react-compiler': { type: 'string' },
  },
})

const bundlerDir = values.bundler
const mode = values.mode
const entry = values.entry
const output = values.output
const assetCatalog = values['asset-catalog']
const frameworkSource = values['framework-source']
const reactCompiler = values['react-compiler'] !== 'false'

if (bundlerDir === undefined || mode === undefined || entry === undefined || output === undefined || assetCatalog === undefined) {
  throw new Error('bundleWorker requires --bundler, --mode, --entry, --output, and --asset-catalog.')
}

if (mode === 'release') {
  if (frameworkSource === undefined) {
    throw new Error('bundleWorker in release mode requires --framework-source.')
  }
  const releaseEntry = join(bundlerDir, 'src/release.ts')
  const imported: unknown = await import(releaseEntry)
  const releaseApi = releaseModuleSchema.parse(imported)
  await releaseApi.bundleStaticFramework(entry, output, frameworkSource, assetCatalog, 'ios', reactCompiler)
} else if (mode === 'debug') {
  const bundleEntry = join(bundlerDir, 'src/bundle.ts')
  const imported: unknown = await import(bundleEntry)
  const bundleApi = bundlerModuleSchema.parse(imported)
  await bundleApi.bundle(entry, output, {
    mode: 'development',
    platform: 'ios',
    assetCatalog: assetCatalog,
    reactCompiler: reactCompiler,
  })
} else {
  throw new Error(`Unsupported bundleWorker mode: ${mode}`)
}
