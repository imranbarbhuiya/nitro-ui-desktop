import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { isMissingFile } from './files'

export const macOSConfigSchema = z.object({
  /** Display name of the macOS application (also used for the .app bundle name). */
  name: z.string().min(1, 'name must not be empty'),
  /** SwiftPM executable product and target name. Defaults to an alphanumeric identifier derived from name. */
  product: z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/, 'product must be a valid Swift identifier').optional(),
  /** Bundle identifier, e.g. com.example.myapp. */
  bundleId: z.string().regex(/^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/, 'bundleId must be a reverse-DNS identifier (e.g. com.example.myapp)'),
  /** Marketing version (CFBundleShortVersionString). */
  version: z.string().min(1).default('1.0.0'),
  /** Build number (CFBundleVersion). */
  buildNumber: z.string().min(1).default('1'),
  /** Minimum macOS version (LSMinimumSystemVersion). */
  minimumMacOS: z.string().regex(/^\d+\.\d+(?:\.\d+)?$/, 'minimumMacOS must be a version like "13.0"').default('13.0'),
  /** Optional entry file relative to app root (falls back to app.json entry, then src/index.tsx). */
  entry: z.string().min(1).optional(),
  /** Optional icon path (.icns, .iconset, or .png) relative to app root. */
  icon: z.string().min(1).optional(),
  /** Optional Info.plist path relative to app root (defaults to macos/Info.plist). */
  infoPlist: z.string().min(1).optional(),
  /** Optional entitlements plist path relative to app root (defaults to macos/Entitlements.plist if present). */
  entitlements: z.string().min(1).optional(),
})

export type MacOSConfig = z.infer<typeof macOSConfigSchema>

export interface ResolvedMacOSConfig extends MacOSConfig {
  product: string
  entry: string
  infoPlist: string
  layoutEngine: string
  reactCompiler: boolean
  modules: string[]
  iosProject: string
  iosScheme: string
}

const optionalAppConfigSchema = z.object({
  name: z.string().min(1).optional(),
  layoutEngine: z.string().min(1).optional(),
  reactCompiler: z.boolean().default(true),
  entry: z.string().min(1).default('src/index.tsx'),
  modules: z.array(z.string().min(1)).default(['Modules/*']),
  ios: z.object({
    project: z.string().min(1).default('ios/NitroUI.xcodeproj'),
    scheme: z.string().min(1).default('NitroUI'),
  }).prefault({}),
})

export type OptionalAppConfig = z.infer<typeof optionalAppConfigSchema>

export function deriveProductName(appName: string): string {
  const cleaned = appName.replace(/[^A-Za-z0-9_]/g, '')
  if (/^[A-Za-z]/.test(cleaned)) return cleaned
  if (cleaned.length > 0) return `App${cleaned}`
  return 'NitroMacOSApp'
}

export function deriveBundleId(appName: string): string {
  const slug = appName.toLowerCase().replace(/[^a-z0-9-]/g, '')
  const segment = slug.length > 0 ? slug : 'nitrouiapp'
  return `com.example.${segment}`
}

export async function readOptionalAppConfig(root: string): Promise<OptionalAppConfig> {
  const path = join(root, 'app.json')
  try {
    const raw = await readFile(path, 'utf8')
    const parsed: unknown = Bun.JSONC.parse(raw)
    return optionalAppConfigSchema.parse(parsed)
  } catch (error) {
    if (isMissingFile(error)) {
      return optionalAppConfigSchema.parse({})
    }
    throw error
  }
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
  const parsed: unknown = Bun.JSONC.parse(raw)
  const macConfig = macOSConfigSchema.parse(parsed)
  const appConfig = await readOptionalAppConfig(root)

  const product = macConfig.product ?? deriveProductName(macConfig.name)
  const entry = macConfig.entry ?? appConfig.entry
  const infoPlist = macConfig.infoPlist ?? 'macos/Info.plist'
  const layoutEngine = appConfig.layoutEngine ?? 'nitro-ui-layout-starlight'

  return {
    name: macConfig.name,
    product: product,
    bundleId: macConfig.bundleId,
    version: macConfig.version,
    buildNumber: macConfig.buildNumber,
    minimumMacOS: macConfig.minimumMacOS,
    entry: entry,
    icon: macConfig.icon,
    infoPlist: infoPlist,
    entitlements: macConfig.entitlements,
    layoutEngine: layoutEngine,
    reactCompiler: appConfig.reactCompiler,
    modules: appConfig.modules,
    iosProject: appConfig.ios.project,
    iosScheme: appConfig.ios.scheme,
  }
}
