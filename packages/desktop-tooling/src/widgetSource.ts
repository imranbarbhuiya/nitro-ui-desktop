import { resolve } from 'node:path'
import { parseAst } from 'rolldown/parseAst'
import { z } from 'zod'
import { displayPath, isMissingFile } from './files'

export const widgetFamilies = ['small', 'medium', 'large', 'extraLarge', 'accessoryCircular', 'accessoryRectangular', 'accessoryInline'] as const

export type WidgetFamily = (typeof widgetFamilies)[number]

export const widgetDeclarationSchema = z.object({
  kind: z.string().regex(/^[A-Za-z0-9._-]*[A-Za-z0-9][A-Za-z0-9._-]*$/, 'kind may only contain letters, digits, ".", "_" and "-", and needs a letter or digit'),
  displayName: z.string(),
  description: z.string(),
  families: z.array(z.enum(widgetFamilies)).min(1),
  background: z.string().optional(),
})

export type WidgetDeclaration = z.infer<typeof widgetDeclarationSchema>

/** The app's `*.widget.tsx` files, sorted so generated code is stable. */
export async function findWidgetFiles(root: string, directory: string): Promise<string[]> {
  const files: string[] = []
  try {
    for await (const path of new Bun.Glob('**/*.widget.tsx').scan({ cwd: resolve(root, directory), absolute: true })) files.push(path)
  } catch (error) {
    if (isMissingFile(error)) return []
    throw error
  }
  return files.sort()
}

// The metadata is read from the syntax tree, because widget code can import native modules that only load in a runtime.
const programSchema = z.object({ body: z.array(z.unknown()) })
const wrapperSchema = z.object({ type: z.enum(['TSAsExpression', 'TSSatisfiesExpression', 'ParenthesizedExpression']), expression: z.unknown() })
const exportSchema = z.object({ type: z.literal('ExportDefaultDeclaration'), declaration: z.unknown() })
const callSchema = z.object({
  type: z.literal('CallExpression'),
  callee: z.object({ type: z.literal('Identifier'), name: z.literal('defineWidget') }),
  arguments: z.tuple([z.unknown()]),
})
const objectSchema = z.object({ type: z.literal('ObjectExpression'), properties: z.array(z.unknown()) })
const propertySchema = z.object({
  type: z.literal('Property'),
  computed: z.literal(false),
  key: z.union([z.object({ type: z.literal('Identifier'), name: z.string() }), z.object({ type: z.literal('Literal'), value: z.string() })]),
  value: z.unknown(),
})
const literalSchema = z.object({ type: z.literal('Literal'), value: z.unknown() })
const arraySchema = z.object({ type: z.literal('ArrayExpression'), elements: z.array(z.unknown()) })

function unwrap(node: unknown): unknown {
  const wrapper = wrapperSchema.safeParse(node)
  return wrapper.success ? unwrap(wrapper.data.expression) : node
}

/** The value of a literal, or of an array of literals. `undefined` for any other expression. */
function literalValue(node: unknown): unknown {
  const value = unwrap(node)
  const literal = literalSchema.safeParse(value)
  if (literal.success) return literal.data.value
  const array = arraySchema.safeParse(value)
  if (array.success === false) return undefined
  const items = array.data.elements.map(literalValue)
  return items.includes(undefined) ? undefined : items
}

/** Reads a widget file's `defineWidget` metadata, which the widget system needs at build time, without running the file. */
export function readWidgetDeclaration(source: string, file: string): WidgetDeclaration {
  const program = programSchema.parse(parseAst(source, { lang: 'tsx' }, file))
  const exported = program.body.map((statement) => exportSchema.safeParse(statement)).find((statement) => statement.success)
  const call = callSchema.safeParse(unwrap(exported?.data?.declaration))
  const options = objectSchema.safeParse(call.success ? unwrap(call.data.arguments[0]) : undefined)
  if (options.success === false) throw new Error(`${displayPath(file)} must use \`export default defineWidget({ ... })\`.`)

  const metadata: Record<string, unknown> = {}
  for (const node of options.data.properties) {
    const property = propertySchema.safeParse(node)
    if (property.success === false) {
      throw new Error(`${displayPath(file)}: write each \`defineWidget\` property out by name, without spreads or computed names, so the build can read them.`)
    }
    const { key } = property.data
    const name = key.type === 'Identifier' ? key.name : key.value
    if (name in widgetDeclarationSchema.shape === false) continue
    const value = literalValue(property.data.value)
    if (value === undefined) throw new Error(`${displayPath(file)}: write \`${name}\` as a literal, so the build can read it.`)
    metadata[name] = value
  }
  const parsed = widgetDeclarationSchema.safeParse(metadata)
  if (parsed.success === false) {
    const issues = parsed.error.issues.map((issue) => `  ${issue.path.join('.')}: ${issue.message}`)
    throw new Error(`Invalid widget in ${displayPath(file)}:\n${issues.join('\n')}`)
  }
  return parsed.data
}
