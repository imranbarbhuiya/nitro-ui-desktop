import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { displayPath, isMissingFile } from '#tooling/files'
import { isPublisher, PUBLISHER_FORMAT } from './distinguishedName'
import { WINDOWS_APP_SDK_VERSION } from './windowsAppSdk'

/** The oldest Windows the template supports: Windows 10 2004 (build 19041), the Windows App SDK's own minimum for WinUI 3. */
export const DEFAULT_MINIMUM_WINDOWS = '10.0.19041.0'
const OLDEST_MINIMUM_WINDOWS_BUILD = 17763

/** One line per problem, such as `  appId: ...`. */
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

const RESERVED_FILE_NAMES = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\..*)?$/i

/** Why `value` can't be a Windows file name (the executable is `<name>.exe`), or undefined when it can. */
export function windowsFileNameIssue(value: string): string | undefined {
  if (value.trim().length === 0) return 'must not be empty or whitespace-only'
  if (/[<>:"/\\|?*]/.test(value)) return 'must not contain any of < > : " / \\ | ? *'
  if (/[\x00-\x1f]/.test(value)) return 'must not contain control characters'
  if (/[. ]$/.test(value)) return 'must not end with a dot or a space'
  if (RESERVED_FILE_NAMES.test(value)) return `"${value}" is a reserved Windows device name`
  if (value.length > 200) return 'must be at most 200 characters'
  return undefined
}

/** `10.0.<build>.<revision>`, as the MSIX `MinVersion` and the app manifest want it. */
export function parseWindowsVersion(value: string): { build: number; revision: number } | undefined {
  const match = /^10\.0\.(\d+)\.(\d+)$/.exec(value)
  if (match === null) return undefined
  return { build: Number(match[1]), revision: Number(match[2]) }
}

/** `1`, `1.2`, `1.2.3`, or `1.2.3.4` as the four-part version Windows wants (`1.2.3.0`), or undefined when invalid. */
export function fourPartVersion(value: string): string | undefined {
  if (/^\d+(?:\.\d+){0,3}$/.test(value) === false) return undefined
  const parts = value.split('.').map(Number)
  if (parts.some((part) => part > 65535)) return undefined
  while (parts.length < 4) parts.push(0)
  return parts.join('.')
}

export const windowsConfigSchema = z.strictObject({
  /** Editor schema reference; ignored. */
  $schema: z.string().optional(),
  /** File name of the executable, without `.exe`. */
  name: z.string().superRefine((value, ctx) => {
    const issue = windowsFileNameIssue(value)
    if (issue !== undefined) ctx.addIssue({ code: 'custom', message: `name ${issue}` })
  }),
  /** Window title and the name shown in Windows. Defaults to `name`. */
  displayName: z.string().trim().min(1, 'displayName must not be empty').optional(),
  /** Application identity (the MSIX package name later), such as `com.example.myapp`. */
  appId: z.string().regex(
    /^[A-Za-z0-9][A-Za-z0-9.-]{2,49}$/,
    'appId must be 3 to 50 letters, digits, dots, or hyphens (e.g. com.example.myapp)',
  ),
  /** Publisher distinguished name, such as `CN=Example`. Must match the signing certificate's subject when packaging. */
  publisher: z.string().refine(isPublisher, PUBLISHER_FORMAT),
  /** App version, padded to four parts (`1.0.0` → `1.0.0.0`). */
  version: z.string().default('1.0.0.0').superRefine((value, ctx) => {
    if (fourPartVersion(value) === undefined) {
      ctx.addIssue({ code: 'custom', message: 'version must be 1 to 4 numbers from 0 to 65535 separated by dots (e.g. 1.0.0.0)' })
    }
  }),
  /** Oldest Windows version the app runs on. */
  minimumWindows: z.string().default(DEFAULT_MINIMUM_WINDOWS).superRefine((value, ctx) => {
    const parsed = parseWindowsVersion(value)
    if (parsed === undefined) {
      ctx.addIssue({ code: 'custom', message: `minimumWindows must be a version like "${DEFAULT_MINIMUM_WINDOWS}"` })
    } else if (parsed.build < OLDEST_MINIMUM_WINDOWS_BUILD) {
      ctx.addIssue({ code: 'custom', message: `minimumWindows must be 10.0.${OLDEST_MINIMUM_WINDOWS_BUILD}.0 or newer (the Windows App SDK's minimum)` })
    }
  }),
  /** The Windows App SDK release the app builds against. nitro-ui-windows supports exactly one. */
  windowsAppSdk: z.strictObject({
    version: z.literal(WINDOWS_APP_SDK_VERSION, {
      error: `windowsAppSdk.version must be "${WINDOWS_APP_SDK_VERSION}", the only Windows App SDK release this nitro-ui-windows supports`,
    }),
  }).prefault({ version: WINDOWS_APP_SDK_VERSION }),
  /** Native modules to link or leave out by package name, overriding detection. */
  nativeModules: z.strictObject({
    include: z.array(z.string().min(1)).default([]),
    exclude: z.array(z.string().min(1)).default([]),
  }).prefault({}),
  /** The app's icon relative to the app root: a square .png of at least 256×256, or an .ico. */
  icon: z.string().min(1).optional(),
  /** Entry file relative to the app root (falls back to app.json `entry`, then `src/index.tsx`). */
  entry: z.string().min(1).optional(),
})

type WindowsConfig = z.infer<typeof windowsConfigSchema>

/** An entry of app.json's `bundler.plugins`: a module path or package name, optionally with JSON options. */
export const bundlerPluginEntrySchema = z.union([z.string().min(1), z.tuple([z.string().min(1), z.unknown()])])

export type BundlerPluginEntry = z.infer<typeof bundlerPluginEntrySchema>

const optionalAppConfigSchema = z.object({
  name: z.string().min(1).optional(),
  layoutEngine: z.string().min(1).default('nitro-ui-layout-starlight'),
  reactCompiler: z.boolean().default(true),
  entry: z.string().min(1).default('src/index.tsx'),
  bundler: z.object({
    plugins: z.array(bundlerPluginEntrySchema).default([]),
  }).prefault({}),
  modules: z.array(z.string().min(1)).default(['Modules/*']),
  scheme: z.string().regex(/^[A-Za-z][A-Za-z0-9+.-]{1,38}$/, 'scheme must be a URL scheme such as "myapp", at most 39 characters long').optional(),
  widgets: z.string().min(1).default('widgets'),
  // The dev server `start` runs takes the iOS project for its `i` key.
  ios: z.object({
    project: z.string().min(1).default('ios/NitroUI.xcodeproj'),
    scheme: z.string().min(1).default('NitroUI'),
  }).prefault({}),
})

type OptionalAppConfig = z.infer<typeof optionalAppConfigSchema>

export interface ResolvedWindowsConfig extends WindowsConfig {
  displayName: string
  version: string
  entry: string
  layoutEngine: string
  reactCompiler: boolean
  bundlerPlugins: BundlerPluginEntry[]
  modules: string[]
  /** app.json's `scheme`, which makes a widget's paths such as `/events/42` into URLs. */
  scheme?: string
  /** app.json's `widgets`, the directory with the app's `*.widget.tsx` files. */
  widgets: string
}

export function deriveAppId(appName: string): string {
  const slug = appName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  const segment = slug.length > 0 ? slug : 'nitrouiapp'
  return `com.example.${segment}`.slice(0, 50).replace(/[.-]+$/, '')
}

/** A file name from a display name: characters Windows rejects are dropped. */
export function deriveExecutableName(appName: string): string {
  const cleaned = appName.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/[. ]+$/, '').trim()
  if (cleaned.length === 0 || RESERVED_FILE_NAMES.test(cleaned)) return 'NitroUIApp'
  return cleaned
}

export async function readOptionalAppConfig(root: string): Promise<OptionalAppConfig> {
  const path = join(root, 'app.json')
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch (error) {
    if (isMissingFile(error)) return optionalAppConfigSchema.parse({})
    throw error
  }
  return parseConfigContents(path, raw, optionalAppConfigSchema)
}

export const WINDOWS_CONFIG_PATH = 'windows/config.json'

export async function readWindowsConfig(root: string): Promise<ResolvedWindowsConfig> {
  const configPath = join(root, WINDOWS_CONFIG_PATH)
  let raw: string
  try {
    raw = await readFile(configPath, 'utf8')
  } catch (error) {
    if (isMissingFile(error)) {
      throw new Error(`Missing ${configPath}. Run \`nitro-ui-windows init\` first to add Windows support to this app.`)
    }
    throw error
  }
  const config = parseConfigContents(configPath, raw, windowsConfigSchema)
  const appConfig = await readOptionalAppConfig(root)
  return {
    ...config,
    displayName: config.displayName ?? config.name,
    version: fourPartVersion(config.version) ?? config.version,
    entry: config.entry ?? appConfig.entry,
    layoutEngine: appConfig.layoutEngine,
    reactCompiler: appConfig.reactCompiler,
    bundlerPlugins: appConfig.bundler.plugins,
    modules: appConfig.modules,
    scheme: appConfig.scheme,
    widgets: appConfig.widgets,
  }
}
