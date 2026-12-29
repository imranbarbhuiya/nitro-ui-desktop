import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { fileExists } from '#tooling/files'
import {
  appManifestSchema,
  updateAgentsMd,
  updateGitignore,
  updatePackageScripts,
  writeIfMissing,
  type InitResult,
} from '#tooling/init'
import { readPackageManifest } from '#tooling/packageDirectory'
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
import { packageRoot } from './packageDirectory'

export interface InitOptions {
  root: string
  name?: string
  bundleId?: string
  quiet?: boolean
}

const SKILL_RELATIVE_PATH = '.agents/skills/nitro-ui-macos/SKILL.md'

const MACOS_AGENTS_SECTION = `## macOS

Use the [nitro-ui-macos skill](${SKILL_RELATIVE_PATH}) when adding, running, building, or debugging macOS support, writing macOS-only code, or using \`nitro-ui-desktop\`.

\`macos/\` is a permanent, user-owned native project (\`macos/config.json\`, \`macos/Package.swift\`, \`macos/Sources/\`, \`macos/Info.plist\`, \`macos/Entitlements.plist\`). \`.nitro/macos/\` contains disposable staged packages and build output. Run \`bun run macos:prepare\` after changing native module configuration or specs; do not edit generated files in \`.nitro/\`.
`

const MACOS_SCRIPTS = {
  'macos': 'nitro-ui-macos run',
  'macos:start': 'nitro-ui-macos start',
  'macos:prepare': 'nitro-ui-macos prepare',
  'macos:build': 'nitro-ui-macos build',
  'macos:package': 'nitro-ui-macos package',
}

const MACOS_GITIGNORE_ENTRIES = ['.nitro/', 'macos/.build/', 'macos/.swiftpm/', 'macos/build/']

export async function initMacOS(options: InitOptions): Promise<InitResult> {
  const { root } = options
  const appConfig = await readOptionalAppConfig(root)

  let fallbackName = basename(root)
  let nameFromPackage = false
  const pkgPath = join(root, 'package.json')
  if (await fileExists(pkgPath)) {
    const raw = await readPackageManifest(pkgPath)
    const parsed = appManifestSchema.safeParse(raw)
    if (parsed.success && parsed.data.name !== undefined && parsed.data.name !== '') {
      fallbackName = parsed.data.name
      nameFromPackage = true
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
        : nameFromPackage
          ? 'the package.json name'
          : 'the directory name'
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
    // A \`nitro-ui-macos test\` run stays in the background.
    if Self.isTestRun == false {
      NSApp.activate(ignoringOtherApps: true)
    }
  }
}

@main
struct ${product}Main {
  @MainActor
  static func main() {
    let app = NSApplication.shared
    app.setActivationPolicy(NitroUIAppDelegate.isTestRun ? .accessory : .regular)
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
    await writeIfMissing(root, 'macos/AppIcon.icns', await readFile(templateIcon), result)
  }

  const templateSkill = join(packageRoot(), 'templates/agents/skills/nitro-ui-macos/SKILL.md')
  await writeIfMissing(root, SKILL_RELATIVE_PATH, await readFile(templateSkill), result)

  const agentsStatus = await updateAgentsMd(
    root,
    { heading: 'macOS', skillPath: SKILL_RELATIVE_PATH, contents: MACOS_AGENTS_SECTION },
    result,
  )
  const gitignoreUpdated = await updateGitignore(root, MACOS_GITIGNORE_ENTRIES)
  const scriptsAdded = await updatePackageScripts(root, MACOS_SCRIPTS)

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
