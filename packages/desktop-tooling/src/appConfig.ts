import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { displayPath, isMissingFile } from './files'

/** One line per problem, such as `  bundleId: bundleId must be a reverse-DNS identifier`. */
export function formatIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => (issue.path.length === 0 ? `  ${issue.message}` : `  ${issue.path.join('.')}: ${issue.message}`))
    .join('\n')
}

/** Parses JSON or JSONC file contents against a schema, naming the file and each problem when they don't match. */
export function parseConfigContents<T extends z.ZodType>(path: string, contents: string, schema: T): z.output<T> {
  let parsed: unknown
  try {
    parsed = Bun.JSONC.parse(contents)
  } catch (error) {
    throw new Error(`Could not parse ${displayPath(path)}: ${error instanceof Error ? error.message : String(error)}`)
  }
  const result = schema.safeParse(parsed)
  if (result.success === false) {
    throw new Error(`Invalid ${displayPath(path)}:\n${formatIssues(result.error)}`)
  }
  return result.data
}

/** An entry of app.json's `bundler.plugins`: a module path or package name, optionally with JSON options. */
export const bundlerPluginEntrySchema = z.union([z.string().min(1), z.tuple([z.string().min(1), z.unknown()])])

export type BundlerPluginEntry = z.infer<typeof bundlerPluginEntrySchema>

/** The app.json fields both CLIs read. Each adds its own `scheme`, whose rules differ between the platforms. */
export const appConfigSchema = z.object({
  name: z.string().min(1).optional(),
  layoutEngine: z.string().min(1).default('nitro-ui-layout-starlight'),
  reactCompiler: z.boolean().default(true),
  entry: z.string().min(1).default('src/index.tsx'),
  bundler: z.object({
    plugins: z.array(bundlerPluginEntrySchema).default([]),
  }).prefault({}),
  modules: z.array(z.string().min(1)).default(['Modules/*']),
  // The dev server `start` runs takes the iOS project for its `i` key.
  ios: z.object({
    project: z.string().min(1).default('ios/NitroUI.xcodeproj'),
    scheme: z.string().min(1).default('NitroUI'),
  }).prefault({}),
  widgets: z.string().min(1).default('widgets'),
})

/** app.json in `root`, or the defaults when the app has none. */
export async function readAppConfig<T extends z.ZodType>(root: string, schema: T): Promise<z.output<T>> {
  const path = join(root, 'app.json')
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch (error) {
    if (isMissingFile(error)) return schema.parse({})
    throw error
  }
  return parseConfigContents(path, raw, schema)
}
