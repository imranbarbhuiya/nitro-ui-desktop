import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { z } from 'zod'
import {
  deriveBundleId,
  deriveProductName,
  escapeSwiftString,
  escapeXml,
  formatIssues,
  macOSConfigSchema,
  macOSPlatformClause,
  readOptionalAppConfig,
} from './config'
import { fileExists, isMissingFile, pathExists } from './files'
import { packageRoot, readPackageManifest } from './packageDirectory'

const packageManifestSchema = z.object({
  name: z.string().optional(),
  scripts: z.record(z.string(), z.string()).optional(),
}).passthrough()

export interface InitOptions {
  root: string
  name?: string
  bundleId?: string
  quiet?: boolean
}

export interface InitResult {
  created: string[]
  skipped: string[]
}

async function writeIfMissing(
  root: string,
  relativePath: string,
  contents: string,
  result: InitResult,
): Promise<void> {
  const fullPath = join(root, relativePath)
  if (await pathExists(fullPath)) {
    result.skipped.push(relativePath)
    return
  }
  await mkdir(dirname(fullPath), { recursive: true })
  await writeFile(fullPath, contents)
  result.created.push(relativePath)
}

async function copyIfMissing(
  root: string,
  relativePath: string,
  sourcePath: string,
  result: InitResult,
): Promise<void> {
  const fullPath = join(root, relativePath)
  if (await pathExists(fullPath)) {
    result.skipped.push(relativePath)
    return
  }
  await mkdir(dirname(fullPath), { recursive: true })
  await copyFile(sourcePath, fullPath)
  result.created.push(relativePath)
}

async function updateGitignore(root: string): Promise<boolean> {
  const gitignorePath = join(root, '.gitignore')
  const entriesToEnsure = ['.nitro/', 'macos/.build/', 'macos/.swiftpm/', 'macos/build/']
  let existing = ''
  try {
    existing = await readFile(gitignorePath, 'utf8')
  } catch (error) {
    if (isMissingFile(error) === false) throw error
  }
  const existingLines = new Set(existing.split(/\r?\n/).map((line) => line.trim()))
  const missing = entriesToEnsure.filter((entry) => existingLines.has(entry) === false)
  if (missing.length === 0) return false
  const separator = existing.length === 0 || existing.endsWith('\n') ? '' : '\n'
  const updated = `${existing}${separator}${missing.join('\n')}\n`
  await writeFile(gitignorePath, updated)
  return true
}

const SKILL_RELATIVE_PATH = '.agents/skills/nitro-ui-macos/SKILL.md'

const MACOS_AGENTS_SECTION = `## macOS

Use the [nitro-ui-macos skill](${SKILL_RELATIVE_PATH}) when adding, running, building, or debugging macOS support, writing macOS-only code, or using \`nitro-ui-desktop\`.

\`macos/\` is a permanent, user-owned native project (\`macos/config.json\`, \`macos/Package.swift\`, \`macos/Sources/\`, \`macos/Info.plist\`, \`macos/Entitlements.plist\`). \`.nitro/macos/\` contains disposable staged packages and build output. Run \`bun run macos:prepare\` after changing native module configuration or specs; do not edit generated files in \`.nitro/\`.
`

function hasMacOSSection(contents: string): boolean {
  return /^##\s+macOS\s*$/im.test(contents) || contents.includes(SKILL_RELATIVE_PATH)
}

async function updateAgentsMd(root: string, result: InitResult): Promise<'created' | 'updated' | 'unchanged'> {
  const agentsPath = join(root, 'AGENTS.md')
  let existing: string | undefined
  try {
    existing = await readFile(agentsPath, 'utf8')
  } catch (error) {
    if (isMissingFile(error) === false) throw error
  }
  if (existing === undefined) {
    await writeFile(agentsPath, `# NitroUI app\n\n${MACOS_AGENTS_SECTION}`)
    result.created.push('AGENTS.md')
    return 'created'
  }
  if (hasMacOSSection(existing)) {
    return 'unchanged'
  }
  const body = existing.trimEnd()
  await writeFile(agentsPath, body.length === 0 ? `# NitroUI app\n\n${MACOS_AGENTS_SECTION}` : `${body}\n\n${MACOS_AGENTS_SECTION}`)
  return 'updated'
}

async function updatePackageScripts(root: string): Promise<string[]> {
  const manifestPath = join(root, 'package.json')
  if ((await fileExists(manifestPath)) === false) return []
  const raw = await readPackageManifest(manifestPath)
  const manifest = packageManifestSchema.parse(raw)
  const scripts: Record<string, string> = { ...(manifest.scripts ?? {}) }
  const desired: Record<string, string> = {
    'macos': 'nitro-ui-macos run',
    'macos:start': 'nitro-ui-macos start',
    'macos:prepare': 'nitro-ui-macos prepare',
    'macos:build': 'nitro-ui-macos build',
    'macos:package': 'nitro-ui-macos package',
  }
  const added: string[] = []
  for (const [key, value] of Object.entries(desired)) {
    if (scripts[key] === undefined) {
      scripts[key] = value
      added.push(key)
    }
  }
  if (added.length === 0) return []
  const rawRecord = z.record(z.string(), z.unknown()).parse(raw)
  const nextManifest = { ...rawRecord, scripts: scripts }
  await writeFile(manifestPath, `${JSON.stringify(nextManifest, undefined, 2)}\n`)
  return added
}

export async function initMacOS(options: InitOptions): Promise<InitResult> {
  const { root } = options
  const appConfig = await readOptionalAppConfig(root)

  let fallbackName = basename(root)
  const pkgPath = join(root, 'package.json')
  if (await fileExists(pkgPath)) {
    const raw = await readPackageManifest(pkgPath)
    const parsed = packageManifestSchema.safeParse(raw)
    if (parsed.success && parsed.data.name !== undefined && parsed.data.name !== '') {
      fallbackName = parsed.data.name
    }
  }

  const rawName = options.name ?? appConfig.name ?? fallbackName
  const product = deriveProductName(rawName)
  const rawBundleId = options.bundleId ?? deriveBundleId(rawName)
  const validated = macOSConfigSchema.safeParse({
    name: rawName,
    product: product,
    bundleId: rawBundleId,
    version: '1.0.0',
    buildNumber: '1',
    minimumMacOS: '13.0',
    icon: 'macos/AppIcon.icns',
  })
  if (validated.success === false) {
    const source = options.name !== undefined
      ? '--name'
      : appConfig.name !== undefined
        ? 'the app.json name'
        : fallbackName === basename(root)
          ? 'the directory name'
          : 'the package.json name'
    throw new Error(
      `Cannot create a macOS app named "${rawName}" (from ${source}):\n${formatIssues(validated.error)}\n` +
      'Pass --name <Name> to choose the app name, and --bundle-id <id> for the bundle ID.',
    )
  }
  const appName = validated.data.name
  const bundleId = validated.data.bundleId
  const minimumMacOS = validated.data.minimumMacOS
  const swiftAppName = escapeSwiftString(appName)
  const xmlAppName = escapeXml(appName)
  const xmlProduct = escapeXml(product)
  const xmlBundleId = escapeXml(bundleId)
  const xmlMinMacOS = escapeXml(minimumMacOS)

  const result: InitResult = { created: [], skipped: [] }

  const configContents = `${JSON.stringify(
    {
      name: appName,
      product: product,
      bundleId: bundleId,
      version: '1.0.0',
      buildNumber: '1',
      minimumMacOS: minimumMacOS,
      icon: 'macos/AppIcon.icns',
    },
    undefined,
    2,
  )}\n`

  const packageSwift = `// swift-tools-version: 6.4

import PackageDescription

let package = Package(
  name: "${product}",
  platforms: [${macOSPlatformClause(minimumMacOS)}],
  dependencies: [
    .package(path: "../.nitro/macos/NitroUIApp"),
  ],
  targets: [
    .executableTarget(
      name: "${product}",
      dependencies: [
        .product(name: "NitroUIApp", package: "NitroUIApp"),
      ],
      swiftSettings: [
        .interoperabilityMode(.Cxx),
      ]
    ),
  ],
  cxxLanguageStandard: .cxx20
)
`

  const mainSwift = `import AppKit
import Foundation
import NitroUIApp

@MainActor
final class AppDelegate: NitroUIAppDelegate {
  override var windowTitle: String { "${swiftAppName}" }
  override var defaultContentSize: CGSize { CGSize(width: 960, height: 640) }

  override func registerAppModules() {
    nitroUIRegisterAppModules()
  }

  override func applicationDidFinishLaunching(_ notification: Notification) {
    #if DEBUG
      registerDevLoader()
    #endif
    super.applicationDidFinishLaunching(notification)
    NSApp.activate(ignoringOtherApps: true)
  }
}

@main
struct ${product}Main {
  @MainActor
  static func main() {
    let app = NSApplication.shared
    app.setActivationPolicy(.regular)
    let delegate = AppDelegate()
    app.delegate = delegate
    withExtendedLifetime(delegate) {
      app.run()
    }
  }
}
`

  const infoPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleDisplayName</key>
  <string>${xmlAppName}</string>
  <key>CFBundleExecutable</key>
  <string>${xmlProduct}</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>${xmlBundleId}</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>${xmlAppName}</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSMinimumSystemVersion</key>
  <string>${xmlMinMacOS}</string>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSPrincipalClass</key>
  <string>NSApplication</string>
</dict>
</plist>
`

  const entitlementsPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>com.apple.security.network.client</key>
  <true/>
</dict>
</plist>
`

  await writeIfMissing(root, 'macos/config.json', configContents, result)
  await writeIfMissing(root, 'macos/Package.swift', packageSwift, result)
  await writeIfMissing(root, `macos/Sources/${product}/main.swift`, mainSwift, result)
  await writeIfMissing(root, 'macos/Info.plist', infoPlist, result)
  await writeIfMissing(root, 'macos/Entitlements.plist', entitlementsPlist, result)

  const templateIcon = join(packageRoot(), 'templates/AppIcon.icns')
  if (await fileExists(templateIcon)) {
    await copyIfMissing(root, 'macos/AppIcon.icns', templateIcon, result)
  }

  const templateSkill = join(packageRoot(), 'templates/agents/skills/nitro-ui-macos/SKILL.md')
  await copyIfMissing(root, SKILL_RELATIVE_PATH, templateSkill, result)

  const agentsStatus = await updateAgentsMd(root, result)
  const gitignoreUpdated = await updateGitignore(root)
  const scriptsAdded = await updatePackageScripts(root)

  if (options.quiet !== true) {
    if (result.created.length > 0) {
      console.log(`Created:\n${result.created.map((file) => `  - ${file}`).join('\n')}`)
    }
    if (result.skipped.length > 0) {
      console.log(`Skipped existing:\n${result.skipped.map((file) => `  - ${file}`).join('\n')}`)
    }
    if (agentsStatus === 'updated') console.log('Updated AGENTS.md with macOS section.')
    if (gitignoreUpdated) console.log('Updated .gitignore with macOS build directories.')
    if (scriptsAdded.length > 0) console.log(`Added package.json scripts: ${scriptsAdded.join(', ')}`)
  }

  return result
}
