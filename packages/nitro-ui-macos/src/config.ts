import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { displayPath, isMissingFile } from '#tooling/files'
import { harnessConfigSchema, type HarnessServer } from '#tooling/harness'

export function escapeSwiftString(value: string): string {
  return value
    .replaceAll('\\', '\\\\')
    .replaceAll('"', '\\"')
    .replaceAll('\r', '\\r')
    .replaceAll('\n', '\\n')
    .replaceAll('\t', '\\t')
    .replaceAll('\0', '\\0')
}

export function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

/** An XML property list whose top-level dictionary holds `body`, the lines of its keys and values. */
export function plistDocument(body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${body}
</dict>
</plist>
`
}

function validateAppName(value: string): string | undefined {
  if (value.trim().length === 0) {
    return 'name must not be empty or whitespace-only'
  }
  if (value.startsWith('.')) {
    return 'name must not start with "."'
  }
  if (value.includes('/')) {
    return 'name must not contain "/" (macOS app bundle names cannot contain path separators)'
  }
  if (/[\x00-\x1f\x7f]/.test(value)) {
    return 'name must not contain control characters'
  }
  return undefined
}

interface ParsedMacOSVersion {
  major: number
  minor: number
  patch: number
}

function parseMinimumMacOS(version: string): ParsedMacOSVersion | undefined {
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?$/.exec(version.trim())
  if (match === null) return undefined
  return { major: Number(match[1]), minor: Number(match[2]), patch: match[3] !== undefined ? Number(match[3]) : 0 }
}

export function macOSVersionsMatch(a: string, b: string): boolean {
  const pa = parseMinimumMacOS(a)
  const pb = parseMinimumMacOS(b)
  if (pa === undefined || pb === undefined) return a.trim() === b.trim()
  return pa.major === pb.major && pa.minor === pb.minor && pa.patch === pb.patch
}

const NAMED_MACOS_PLATFORM_VERSIONS = new Set([13, 14, 15, 26])

export function macOSPlatformClause(minimumMacOS: string): string {
  const parsed = parseMinimumMacOS(minimumMacOS)
  if (parsed === undefined) {
    return `.macOS("${escapeSwiftString(minimumMacOS)}")`
  }
  if (parsed.minor === 0 && parsed.patch === 0 && NAMED_MACOS_PLATFORM_VERSIONS.has(parsed.major)) {
    return `.macOS(.v${parsed.major})`
  }
  const normalized = parsed.patch === 0
    ? `${parsed.major}.${parsed.minor}`
    : `${parsed.major}.${parsed.minor}.${parsed.patch}`
  return `.macOS("${normalized}")`
}

export function extractPackageMacOSVersion(manifestContents: string): string | undefined {
  const withoutBlockComments = manifestContents.replace(/\/\*[\s\S]*?\*\//g, '')
  const withoutComments = withoutBlockComments.replace(/\/\/[^\n]*/g, '')
  const platformsMatch = /\bplatforms\s*:\s*\[([\s\S]*?)\]/.exec(withoutComments)
  if (platformsMatch === null) return undefined
  const body = platformsMatch[1] ?? ''
  const namedMatch = /(?:SupportedPlatform)?\.macOS\s*\(\s*\.v(\d+)(?:_(\d+))?\s*\)/.exec(body)
  if (namedMatch !== null) {
    const major = namedMatch[1]
    const minor = namedMatch[2] ?? '0'
    return `${major}.${minor}`
  }
  const stringMatch = /(?:SupportedPlatform)?\.macOS\s*\(\s*"([^"]+)"\s*\)/.exec(body)
  if (stringMatch !== null) {
    const raw = stringMatch[1] ?? ''
    if (/^\d+$/.test(raw)) return `${raw}.0`
    return raw
  }
  return undefined
}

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

export const macOSConfigSchema = z.strictObject({
  /** Editor schema reference; ignored. */
  $schema: z.string().optional(),
  /** Display name of the macOS application (also used for the .app bundle name). */
  name: z.string().superRefine((value, ctx) => {
    const issue = validateAppName(value)
    if (issue !== undefined) {
      ctx.addIssue({ code: 'custom', message: issue })
    }
  }),
  /** SwiftPM executable product and target name. Defaults to an alphanumeric identifier derived from name. */
  product: z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/, 'product must be a valid Swift identifier').optional(),
  /** Bundle identifier, e.g. com.example.myapp. */
  bundleId: z.string().regex(/^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/, 'bundleId must be a reverse-DNS identifier (e.g. com.example.myapp)'),
  /** Marketing version (CFBundleShortVersionString). */
  version: z.string().min(1).default('1.0.0'),
  /** Build number (CFBundleVersion). */
  buildNumber: z.string().min(1).default('1'),
  /** Minimum macOS version (LSMinimumSystemVersion). */
  minimumMacOS: z.string()
    .regex(/^\d+\.\d+(?:\.\d+)?$/, 'minimumMacOS must be a version like "13.0"')
    .superRefine((value, ctx) => {
      const parsed = parseMinimumMacOS(value)
      if (parsed === undefined || parsed.major < 13) {
        ctx.addIssue({ code: 'custom', message: 'minimumMacOS must be 13.0 or newer' })
      }
    })
    .default('13.0'),
  /** Native modules to link or leave out by package name, overriding detection. */
  nativeModules: z.strictObject({
    include: z.array(z.string().min(1)).default([]),
    exclude: z.array(z.string().min(1)).default([]),
  }).prefault({}),
  /** Optional entry file relative to app root (falls back to app.json entry, then src/index.tsx). */
  entry: z.string().min(1).optional(),
  /** Optional icon path (.icns, .iconset, or .png) relative to app root. */
  icon: z.string().min(1).optional(),
  /** Optional Info.plist path relative to app root (defaults to macos/Info.plist if present). */
  infoPlist: z.string().min(1).optional(),
  /** Optional entitlements plist path relative to app root (defaults to macos/Entitlements.plist if present). */
  entitlements: z.string().min(1).optional(),
  /**
   * App Group the app shares with its widgets, starting with the Team ID that signs both. Sandboxed apps need one.
   * Builds without --sign don't use it, as macOS opens a group only to its own team.
   */
  appGroup: z.string().regex(/^[A-Za-z0-9.-]+$/, 'appGroup must be an App Group identifier (e.g. TEAMID.com.example.myapp)').optional(),
})

type MacOSConfig = z.infer<typeof macOSConfigSchema>

/** An entry of app.json's `bundler.plugins`: a module path or package name, optionally with JSON options. */
export const bundlerPluginEntrySchema = z.union([z.string().min(1), z.tuple([z.string().min(1), z.unknown()])])

export type BundlerPluginEntry = z.infer<typeof bundlerPluginEntrySchema>

export interface ResolvedMacOSConfig extends MacOSConfig {
  product: string
  entry: string
  layoutEngine: string
  reactCompiler: boolean
  /** app.json's `bundler.plugins`, which every macOS bundle runs as on iOS. */
  bundlerPlugins: BundlerPluginEntry[]
  modules: string[]
  iosProject: string
  /** app.json's `harness.servers`, which `test` starts for the run. */
  harnessServers: HarnessServer[]
  /** app.json's `widgets`, the directory with the app's `*.widget.tsx` files. */
  widgets: string
  /** app.json's `scheme`, which opens the app from links. */
  scheme?: string
}

const optionalAppConfigSchema = z.object({
  name: z.string().min(1).optional(),
  layoutEngine: z.string().min(1).default('nitro-ui-layout-starlight'),
  reactCompiler: z.boolean().default(true),
  entry: z.string().min(1).default('src/index.tsx'),
  bundler: z.object({
    plugins: z.array(bundlerPluginEntrySchema).default([]),
  }).prefault({}),
  modules: z.array(z.string().min(1)).default(['Modules/*']),
  ios: z.object({
    project: z.string().min(1).default('ios/NitroUI.xcodeproj'),
    scheme: z.string().min(1).default('NitroUI'),
  }).prefault({}),
  harness: harnessConfigSchema,
  widgets: z.string().min(1).default('widgets'),
  scheme: z.string().regex(/^[A-Za-z][A-Za-z0-9+.-]*$/, 'scheme must be a URL scheme such as "myapp"').optional(),
})

type OptionalAppConfig = z.infer<typeof optionalAppConfigSchema>

export function deriveProductName(appName: string): string {
  const cleaned = appName.replace(/[^A-Za-z0-9_]/g, '')
  if (/^[A-Za-z]/.test(cleaned)) return cleaned
  if (cleaned.length > 0) return `App${cleaned}`
  return 'NitroMacOSApp'
}

export function deriveBundleId(appName: string): string {
  const slug = appName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  const segment = slug.length > 0 ? slug : 'nitrouiapp'
  return `com.example.${segment}`
}

export async function readOptionalAppConfig(root: string): Promise<OptionalAppConfig> {
  const path = join(root, 'app.json')
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch (error) {
    if (isMissingFile(error)) {
      return optionalAppConfigSchema.parse({})
    }
    throw error
  }
  return parseConfigContents(path, raw, optionalAppConfigSchema)
}

export async function readMacOSConfig(root: string): Promise<ResolvedMacOSConfig> {
  const configPath = join(root, 'macos/config.json')
  let raw: string
  try {
    raw = await readFile(configPath, 'utf8')
  } catch (error) {
    if (isMissingFile(error)) {
      throw new Error(`Missing ${configPath}. Run \`nitro-ui-macos init\` first to add macOS support to this app.`)
    }
    throw error
  }
  const macConfig = parseConfigContents(configPath, raw, macOSConfigSchema)
  const appConfig = await readOptionalAppConfig(root)

  const product = macConfig.product ?? deriveProductName(macConfig.name)
  const entry = macConfig.entry ?? appConfig.entry

  return {
    name: macConfig.name,
    product: product,
    bundleId: macConfig.bundleId,
    version: macConfig.version,
    buildNumber: macConfig.buildNumber,
    minimumMacOS: macConfig.minimumMacOS,
    entry: entry,
    icon: macConfig.icon,
    infoPlist: macConfig.infoPlist,
    entitlements: macConfig.entitlements,
    appGroup: macConfig.appGroup,
    layoutEngine: appConfig.layoutEngine,
    reactCompiler: appConfig.reactCompiler,
    bundlerPlugins: appConfig.bundler.plugins,
    modules: appConfig.modules,
    nativeModules: macConfig.nativeModules,
    iosProject: appConfig.ios.project,
    harnessServers: appConfig.harness.servers,
    widgets: appConfig.widgets,
    scheme: appConfig.scheme,
  }
}
