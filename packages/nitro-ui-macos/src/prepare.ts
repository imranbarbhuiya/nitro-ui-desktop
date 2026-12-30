import { mkdir, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { assertInsideStage, fileExists, linkPath, writeChanged } from '#tooling/files'
import {
  extractPackageMacOSVersion,
  macOSPlatformClause,
  macOSVersionsMatch,
  readMacOSConfig,
  type ResolvedMacOSConfig,
} from './config'
import { addMacOSPlatform, discoverMacModules, generateMacModules, MODULE_ENTRY_OVERLAYS, type DiscoveredMacModule } from './modules'
import { packageDirectory } from '#tooling/packageDirectory'
import { packageRoot, resolutionRoots } from './packageDirectory'
import { verifyDesktopPackageVersion, verifyInstalledVersions } from './versions'
import { prepareWidgets, widgetsSwiftSource, WIDGET_PRODUCT, type MacWidgets } from './widgets'

interface PrepareResult {
  config: ResolvedMacOSConfig
  includedModules: DiscoveredMacModule[]
  nativeDirectory: string
  widgets: MacWidgets | undefined
}

/** nitro-ui-core Swift files replaced by the Mac versions in native/nitro-ui-core/Sources/NitroUICoreMac. */
export const MAC_CORE_OVERRIDES = new Set([
  'AnimationFrameDisplayLink.swift',
  'HybridApplicationLifecycle.swift',
])

/** The nitro-ui-core targets linked whole, next to the NitroUICore target the Mac overrides are staged into. */
export const SHARED_CORE_TARGETS = ['NitroUICallbacks', 'NitroUIErrorReporting', 'NitroUIErrors', 'NitroUIURL']

/** The nitro-ui-runtime targets that have no UIKit code, linked whole. */
export const SHARED_RUNTIME_TARGETS = [
  'NitroBundleStorage',
  'NitroUIRuntimeCore',
  'NitroUIRuntimeCoreCxx',
  'NitroUIRuntimeCxx',
  'NitroUIRuntimeNetworking',
  'NitroUIRuntimeNetworkingCxx',
]

/** The files of the NitroUIRuntime target shared with macOS; the rest is replaced by NitroUIRuntimeMac. */
export const SHARED_RUNTIME_SWIFT_FILES = ['BundleStore.swift', 'RuntimeModule+app.swift']

/** The nitro-ui-dev Swift files shared with macOS; the rest is replaced by NitroUIDevMac. */
export const SHARED_DEV_SWIFT_FILES = [
  'HybridDevBundles.swift',
  'HybridDevLoadingView.swift',
  'HybridDevMenu.swift',
  'HybridDevToast.swift',
]

/** The same minimum as the overlays' own manifests. */
const WIDGET_PACKAGE_PLATFORM = '.macOS(.v13)'

async function pruneUnexpectedEntries(stageRoot: string, directory: string, expected: Set<string>): Promise<void> {
  await assertInsideStage(directory, stageRoot)
  const entries = await readdir(directory)
  for (const entry of entries) {
    if (expected.has(entry)) continue
    await rm(join(directory, entry), { recursive: true, force: true })
  }
}

async function copyManifest(sourceManifest: string, destinationDir: string): Promise<void> {
  const contents = await readFile(sourceManifest, 'utf8')
  await writeChanged(join(destinationDir, 'Package.swift'), contents)
}

async function stagePassthroughPackage(
  stageRoot: string,
  destinationDir: string,
  sourceDir: string,
  files: string[],
): Promise<void> {
  await mkdir(destinationDir, { recursive: true })
  const expected = new Set<string>()
  for (const file of files) {
    expected.add(file.split('/')[0] ?? file)
    const sourcePath = join(sourceDir, file)
    const destinationPath = join(destinationDir, file)
    if (file === 'Package.swift') {
      await copyManifest(sourcePath, destinationDir)
    } else {
      await linkPath(destinationPath, sourcePath, stageRoot)
    }
  }
  await pruneUnexpectedEntries(stageRoot, destinationDir, expected)
}

async function stageSwiftPackage(
  stageRoot: string,
  destinationDir: string,
  sourceDir: string,
  includeTopLevelFiles: boolean,
  addedPlatform?: string,
  /** Top-level entries linked to another directory instead of the one in `sourceDir`. */
  replacedEntries: Record<string, string> = {},
): Promise<void> {
  await mkdir(destinationDir, { recursive: true })
  const manifest = await readFile(join(sourceDir, 'Package.swift'), 'utf8')
  const contents = addedPlatform === undefined ? manifest : addMacOSPlatform(manifest, addedPlatform)
  await writeChanged(join(destinationDir, 'Package.swift'), contents)
  const entries = await readdir(sourceDir, { withFileTypes: true })
  const expected = new Set(['Package.swift'])
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'Package.swift') continue
    if (entry.isDirectory() === false && entry.isSymbolicLink() === false && includeTopLevelFiles === false) continue
    expected.add(entry.name)
    await linkPath(join(destinationDir, entry.name), replacedEntries[entry.name] ?? join(sourceDir, entry.name), stageRoot)
  }
  await pruneUnexpectedEntries(stageRoot, destinationDir, expected)
}

async function stageNitroCore(stageRoot: string, destinationDir: string, sourceDir: string, overlayRoot: string): Promise<void> {
  await mkdir(destinationDir, { recursive: true })
  await copyManifest(join(overlayRoot, 'nitro-core/Package.swift'), destinationDir)
  await linkPath(join(destinationDir, 'native'), join(sourceDir, 'native'), stageRoot)
  await pruneUnexpectedEntries(stageRoot, destinationDir, new Set(['Package.swift', 'native']))
}

async function stageNitroUICore(stageRoot: string, destinationDir: string, sourceDir: string, overlayRoot: string): Promise<void> {
  await mkdir(destinationDir, { recursive: true })
  await copyManifest(join(overlayRoot, 'nitro-ui-core/Package.swift'), destinationDir)
  await linkPath(join(destinationDir, 'third-party'), join(sourceDir, 'third-party'), stageRoot)
  await linkPath(join(destinationDir, 'nitrogen/generated'), join(sourceDir, 'nitrogen/generated'), stageRoot)

  const sourcesDir = join(destinationDir, 'Sources')
  await mkdir(sourcesDir, { recursive: true })
  for (const target of SHARED_CORE_TARGETS) {
    await linkPath(join(sourcesDir, target), join(sourceDir, 'Sources', target), stageRoot)
  }

  const coreSwiftDir = join(sourcesDir, 'NitroUICore')
  await mkdir(coreSwiftDir, { recursive: true })
  const upstreamCoreFiles = await readdir(join(sourceDir, 'Sources/NitroUICore'))
  const expectedSwift = new Set<string>()
  for (const file of upstreamCoreFiles) {
    if (file.startsWith('.')) continue
    expectedSwift.add(file)
    if (MAC_CORE_OVERRIDES.has(file)) {
      await linkPath(
        join(coreSwiftDir, file),
        join(overlayRoot, 'nitro-ui-core/Sources/NitroUICoreMac', file),
        stageRoot,
      )
    } else {
      await linkPath(join(coreSwiftDir, file), join(sourceDir, 'Sources/NitroUICore', file), stageRoot)
    }
  }
  for (const overrideFile of MAC_CORE_OVERRIDES) {
    if (expectedSwift.has(overrideFile) === false) {
      expectedSwift.add(overrideFile)
      await linkPath(
        join(coreSwiftDir, overrideFile),
        join(overlayRoot, 'nitro-ui-core/Sources/NitroUICoreMac', overrideFile),
        stageRoot,
      )
    }
  }
  await pruneUnexpectedEntries(stageRoot, coreSwiftDir, expectedSwift)
  await pruneUnexpectedEntries(stageRoot, sourcesDir, new Set(['NitroUICore', ...SHARED_CORE_TARGETS]))
  await pruneUnexpectedEntries(stageRoot, destinationDir, new Set(['Package.swift', 'Sources', 'nitrogen', 'third-party']))
}

async function stageOverlayWithGenerated(stageRoot: string, options: {
  destinationDir: string
  installedDir: string
  overlayDir: string
  macSourceRelative: string
}): Promise<void> {
  const { destinationDir, installedDir, overlayDir, macSourceRelative } = options
  await mkdir(destinationDir, { recursive: true })
  await copyManifest(join(overlayDir, 'Package.swift'), destinationDir)
  await linkPath(join(destinationDir, 'nitrogen/generated'), join(installedDir, 'nitrogen/generated'), stageRoot)
  await linkPath(join(destinationDir, macSourceRelative), join(overlayDir, macSourceRelative), stageRoot)
  const topLevelDir = macSourceRelative.split('/')[0] ?? macSourceRelative
  await pruneUnexpectedEntries(stageRoot, destinationDir, new Set(['Package.swift', 'nitrogen', topLevelDir]))
}

async function stageNitroUIRuntime(stageRoot: string, destinationDir: string, sourceDir: string, overlayRoot: string): Promise<void> {
  await mkdir(destinationDir, { recursive: true })
  await copyManifest(join(overlayRoot, 'nitro-ui-runtime/Package.swift'), destinationDir)
  const sourcesDir = join(destinationDir, 'Sources')
  await mkdir(sourcesDir, { recursive: true })
  for (const target of SHARED_RUNTIME_TARGETS) {
    await linkPath(join(sourcesDir, target), join(sourceDir, 'Sources', target), stageRoot)
  }
  await linkPath(join(sourcesDir, 'NitroUIRuntimeMac'), join(overlayRoot, 'nitro-ui-runtime/Sources/NitroUIRuntimeMac'), stageRoot)

  const sharedSwiftDir = join(sourcesDir, 'NitroUIRuntime')
  await mkdir(sharedSwiftDir, { recursive: true })
  for (const file of SHARED_RUNTIME_SWIFT_FILES) {
    await linkPath(join(sharedSwiftDir, file), join(sourceDir, 'Sources/NitroUIRuntime', file), stageRoot)
  }
  await pruneUnexpectedEntries(stageRoot, sharedSwiftDir, new Set(SHARED_RUNTIME_SWIFT_FILES))
  await pruneUnexpectedEntries(stageRoot, sourcesDir, new Set(['NitroUIRuntime', 'NitroUIRuntimeMac', ...SHARED_RUNTIME_TARGETS]))
  await pruneUnexpectedEntries(stageRoot, destinationDir, new Set(['Package.swift', 'Sources']))
}

/** Upstream's Swift files in `directory`, with the ones in the overlay's directory added or replacing them. */
async function stageMergedDirectory(stageRoot: string, destinationDir: string, sourceDir: string, overlayDir: string): Promise<void> {
  await mkdir(destinationDir, { recursive: true })
  const [upstream, overlay] = await Promise.all([readdir(sourceDir), readdir(overlayDir)])
  for (const file of upstream) {
    if (overlay.includes(file) === false) await linkPath(join(destinationDir, file), join(sourceDir, file), stageRoot)
  }
  for (const file of overlay) await linkPath(join(destinationDir, file), join(overlayDir, file), stageRoot)
  await pruneUnexpectedEntries(stageRoot, destinationDir, new Set([...upstream, ...overlay]))
}

/** Stages nitro-ui-widgets or nitro-ui-swiftui: upstream's sources with macOS declared, and the overlay's files in `directories`. */
async function stageWidgetPackage(stageRoot: string, destinationDir: string, sourceDir: string, overlayDir: string, directories: string[]): Promise<void> {
  await mkdir(destinationDir, { recursive: true })
  const manifest = await readFile(join(sourceDir, 'Package.swift'), 'utf8')
  await writeChanged(join(destinationDir, 'Package.swift'), addMacOSPlatform(manifest, WIDGET_PACKAGE_PLATFORM))
  await linkPath(join(destinationDir, 'nitrogen'), join(sourceDir, 'nitrogen'), stageRoot)
  for (const directory of directories) {
    await stageMergedDirectory(stageRoot, join(destinationDir, directory), join(sourceDir, directory), join(overlayDir, directory))
  }
  await pruneUnexpectedEntries(stageRoot, destinationDir, new Set(['Package.swift', 'nitrogen', ...directories]))
}

async function stageNitroUIDev(stageRoot: string, destinationDir: string, sourceDir: string, overlayRoot: string): Promise<void> {
  await mkdir(destinationDir, { recursive: true })
  await copyManifest(join(overlayRoot, 'nitro-ui-dev/Package.swift'), destinationDir)
  await linkPath(join(destinationDir, 'nitrogen/generated'), join(sourceDir, 'nitrogen/generated'), stageRoot)
  const sourcesDir = join(destinationDir, 'Sources')
  await mkdir(sourcesDir, { recursive: true })
  await linkPath(join(sourcesDir, 'NitroUIDevMac'), join(overlayRoot, 'nitro-ui-dev/Sources/NitroUIDevMac'), stageRoot)

  const sharedSwiftDir = join(sourcesDir, 'NitroUIDev')
  await mkdir(sharedSwiftDir, { recursive: true })
  for (const file of SHARED_DEV_SWIFT_FILES) {
    await linkPath(join(sharedSwiftDir, file), join(sourceDir, 'Sources/NitroUIDev', file), stageRoot)
  }
  await pruneUnexpectedEntries(stageRoot, sharedSwiftDir, new Set(SHARED_DEV_SWIFT_FILES))
  await pruneUnexpectedEntries(stageRoot, sourcesDir, new Set(['NitroUIDev', 'NitroUIDevMac']))
  await pruneUnexpectedEntries(stageRoot, destinationDir, new Set(['Package.swift', 'Sources', 'nitrogen']))
}

/** The widget extension's targets. It links the runtime without the UI, and only the native modules its widgets import. */
function widgetTargets(widgets: MacWidgets): string {
  const modules = widgets.modules.map((module) => `        .product(name: "${module.name}", package: "${module.wrapper}"),`)
  const networking = widgets.networking ? '\n        .product(name: "NitroUIRuntimeNetworking", package: "nitro-ui-runtime"),' : ''
  return `
    .target(
      name: "${WIDGET_PRODUCT}Cxx",
      dependencies: [
${modules.join('\n')}
      ],
      path: "Sources/${WIDGET_PRODUCT}Cxx",
      publicHeadersPath: "include",
      cxxSettings: [.disableWarning("nullability-extension")]
    ),
    .executableTarget(
      name: "${WIDGET_PRODUCT}",
      dependencies: [
        "${WIDGET_PRODUCT}Cxx",
        .product(name: "NitroWidgetsExtension", package: "app-nitrowidgets"),
        .product(name: "NitroUIRuntimeCore", package: "nitro-ui-runtime"),${networking}
      ],
      path: "Sources/${WIDGET_PRODUCT}",
      swiftSettings: [
        .interoperabilityMode(.Cxx),
        .unsafeFlags(["-application-extension"]),
      ],
      // The system starts an extension at NSExtensionMain, which then finds the WidgetBundle.
      linkerSettings: [.unsafeFlags(["-Xlinker", "-e", "-Xlinker", "_NSExtensionMain"])]
    ),`
}

async function writeWidgetSources(sourcesDirectory: string, widgets: MacWidgets | undefined): Promise<void> {
  const swiftDirectory = join(sourcesDirectory, WIDGET_PRODUCT)
  const cxxDirectory = join(sourcesDirectory, `${WIDGET_PRODUCT}Cxx`)
  if (widgets === undefined) {
    await rm(swiftDirectory, { recursive: true, force: true })
    await rm(cxxDirectory, { recursive: true, force: true })
    return
  }
  await writeChanged(join(swiftDirectory, `${WIDGET_PRODUCT}.swift`), widgetsSwiftSource(widgets.declarations, widgets.networking))
  await writeChanged(join(cxxDirectory, 'include', `${WIDGET_PRODUCT}Cxx.h`), `#pragma once
#ifdef __cplusplus
extern "C" {
#endif
void nitroUIRegisterWidgetModules(void);
#ifdef __cplusplus
}
#endif
`)
  await writeChanged(join(cxxDirectory, `${WIDGET_PRODUCT}Cxx.cpp`), `#include "${WIDGET_PRODUCT}Cxx.h"
${widgets.modules.map((module) => `#include <${module.name}/${module.name}Autolinking.hpp>`).join('\n')}
#include <NitroUISwiftUI/NitroUISwiftUIAutolinking.hpp>

void nitroUIRegisterWidgetModules(void) {
  margelo::nitro::swiftui::registerHybridClasses();
${widgets.modules.map((module) => `  margelo::nitro::${module.namespace}::registerHybridClasses();`).join('\n')}
}
`)
}

async function writeNitroUIAppPackage(
  appPackageDirectory: string,
  modules: DiscoveredMacModule[],
  includeDev: boolean,
  minimumMacOS: string,
  widgets: MacWidgets | undefined,
): Promise<void> {
  const packages: { wrapper: string; product: string }[] = [
    { wrapper: 'layout-provider', product: 'NitroLayoutProvider' },
    { wrapper: 'nitro-ui-runtime', product: 'NitroUIRuntime' },
    { wrapper: 'nitro-ui-renderer', product: 'NitroUIRenderer' },
    { wrapper: 'nitro-ui-navigation', product: 'NitroUINavigation' },
    { wrapper: 'nitro-networking', product: 'NitroUINetworking' },
  ]
  if (includeDev) {
    packages.push({ wrapper: 'nitro-ui-dev', product: 'NitroUIDev' })
  }
  for (const module of modules) {
    packages.push({ wrapper: module.wrapper, product: module.name })
  }

  const dependencyLines = packages.map((item) => `    .package(path: "../native/${item.wrapper}")`)
  const productLines = packages.map((item) => `        .product(name: "${item.product}", package: "${item.wrapper}")`)

  const manifest = `// swift-tools-version: 6.4
import PackageDescription

let package = Package(
  name: "NitroUIApp",
  platforms: [${macOSPlatformClause(minimumMacOS)}],
  products: [
    .library(name: "NitroUIApp", targets: ["NitroUIApp", "NitroUIAppCxx"]),${widgets === undefined ? '' : `\n    .executable(name: "${WIDGET_PRODUCT}", targets: ["${WIDGET_PRODUCT}"]),`}
  ],
  dependencies: [
${dependencyLines.join(',\n')}
  ],
  targets: [${widgets === undefined ? '' : widgetTargets(widgets)}
    .target(
      name: "NitroUIAppCxx",
      dependencies: [
${productLines.join(',\n')}
      ],
      path: "Sources/NitroUIAppCxx",
      publicHeadersPath: "include",
      cxxSettings: [
        .define("DEBUG", .when(configuration: .debug)),
        .define("NDEBUG", .when(configuration: .release)),
        .disableWarning("nullability-extension"),
      ]
    ),
    .target(
      name: "NitroUIApp",
      dependencies: [
        "NitroUIAppCxx",
${productLines.join(',\n')}
      ],
      path: "Sources/NitroUIApp",
      swiftSettings: [
        .interoperabilityMode(.Cxx),
      ]
    ),
  ],
  cxxLanguageStandard: .cxx20
)
`

  const includeLines = modules.map((module) => `#include <${module.name}/${module.name}Autolinking.hpp>`)
  const registrationLines = modules.map(
    (module) => `    margelo::nitro::${module.namespace}::registerHybridClasses();`,
  )

  const devInclude = includeDev
    ? '#ifdef DEBUG\n#include <NitroUIDev/NitroUIDevAutolinking.hpp>\n#endif\n'
    : ''
  const devRegistration = includeDev
    ? '#ifdef DEBUG\n    margelo::nitro::dev::registerHybridClasses();\n#endif\n'
    : ''

  const cxxSource = `#include "NitroUIAppCxx.h"
#include <mutex>
${devInclude}${includeLines.join('\n')}

void nitroUIRegisterAppModules(void) {
  static std::once_flag once;
  std::call_once(once, [] {
${devRegistration}${registrationLines.join('\n')}
  });
}
`

  const cxxHeader = `#pragma once
#ifdef __cplusplus
extern "C" {
#endif
void nitroUIRegisterAppModules(void);
#ifdef __cplusplus
}
#endif
`

  const devReexport = includeDev ? '#if DEBUG\n@_exported import NitroUIDev\n#endif\n' : ''
  const swiftReexports = `@_exported import NitroUIAppCxx
@_exported import NitroUIRuntime
${devReexport}`

  await writeChanged(join(appPackageDirectory, 'Package.swift'), manifest)
  await writeWidgetSources(join(appPackageDirectory, 'Sources'), widgets)
  await writeChanged(join(appPackageDirectory, 'Sources/NitroUIAppCxx/NitroUIAppCxx.cpp'), cxxSource)
  await writeChanged(join(appPackageDirectory, 'Sources/NitroUIAppCxx/include/NitroUIAppCxx.h'), cxxHeader)
  await writeChanged(join(appPackageDirectory, 'Sources/NitroUIApp/NitroUIApp.swift'), swiftReexports)
}

/** Matches `nitro-ui prepare`'s summary, plus how many modules were skipped on macOS when there are any. */
export function prepareSummary(name: string, linked: number, skipped: number): string {
  const summary = `Prepared ${name} for macOS: resolved framework sources and ${linked} app modules.`
  return skipped === 0 ? summary : `${summary} Skipped ${skipped} that don't support macOS (see the warnings above).`
}

export async function prepareMacOS(
  root: string,
  options: { clean?: boolean; quiet?: boolean; includeDev?: boolean; envFile?: string } = {},
): Promise<PrepareResult> {
  const clean = options.clean ?? false
  const includeDev = options.includeDev ?? true
  const config = await readMacOSConfig(root)
  const appPackageSwiftPath = join(root, 'macos/Package.swift')
  if ((await fileExists(appPackageSwiftPath)) === false) {
    throw new Error(`Missing ${appPackageSwiftPath}. Run \`nitro-ui-macos init\` first to create the macOS project.`)
  }
  const appPackageSwift = await readFile(appPackageSwiftPath, 'utf8')
  const declaredMacOS = extractPackageMacOSVersion(appPackageSwift)
  if (declaredMacOS === undefined) {
    throw new Error(
      `macos/Package.swift does not declare a .macOS(...) deployment target in \`platforms\`. ` +
      `Add \`platforms: [${macOSPlatformClause(config.minimumMacOS)}]\` to match macos/config.json minimumMacOS "${config.minimumMacOS}".`,
    )
  }
  if (macOSVersionsMatch(declaredMacOS, config.minimumMacOS) === false) {
    throw new Error(
      `macos/config.json sets minimumMacOS "${config.minimumMacOS}", but macos/Package.swift declares macOS "${declaredMacOS}". ` +
      `Update macos/Package.swift to ${macOSPlatformClause(config.minimumMacOS)} or change minimumMacOS in macos/config.json so they match.`,
    )
  }
  const searchRoots = resolutionRoots(root)
  const resolved = await verifyInstalledVersions({
    root: root,
    searchRoots: searchRoots,
    layoutEngine: config.layoutEngine,
  })

  const discovery = await discoverMacModules(root, config.modules, config.nativeModules)
  const desktop = discovery.included.find((module) => module.packageName === 'nitro-ui-desktop')
  if (desktop !== undefined) await verifyDesktopPackageVersion(desktop.directory)
  for (const skipped of discovery.skipped) {
    console.warn(`[nitro-ui-macos] Skipping native module "${skipped.packageName}" (${skipped.name}): ${skipped.reason}.`)
  }

  await generateMacModules({
    root: root,
    searchRoots: searchRoots,
    modules: discovery.included,
    clean: clean,
  })

  const appleModules: DiscoveredMacModule[] = []
  for (const module of discovery.included) {
    const header = join(module.directory, 'nitrogen/generated/apple/c++/include', module.name, `${module.name}Autolinking.hpp`)
    if (await fileExists(header)) {
      appleModules.push(module)
    } else {
      console.warn(`[nitro-ui-macos] Skipping native module "${module.packageName}" (${module.name}): missing generated Apple autolinking header.`)
    }
  }

  const macosStageRoot = join(root, '.nitro/macos')
  const nativeDirectory = join(macosStageRoot, 'native')
  const appPackageDirectory = join(macosStageRoot, 'NitroUIApp')
  await mkdir(nativeDirectory, { recursive: true })

  const overlayRoot = join(packageRoot(), 'native')
  const expectedNative = new Set<string>([
    'nitro-core',
    'nitro-hermes',
    'nitro-ui-layout',
    'layout-provider',
    'nitro-networking',
    'nitro-ui-core',
    'nitro-ui-renderer',
    'nitro-ui-navigation',
    'nitro-ui-runtime',
    'nitro-ui-dev',
  ])

  const getDir = (name: string): string => {
    const entry = resolved.get(name)
    if (entry === undefined) throw new Error(`Internal error: package "${name}" was not resolved.`)
    return entry.directory
  }

  await stageNitroCore(macosStageRoot, join(nativeDirectory, 'nitro-core'), getDir('nitro-core'), overlayRoot)
  await stagePassthroughPackage(macosStageRoot, join(nativeDirectory, 'nitro-hermes'), getDir('nitro-hermes'), [
    'Package.swift',
    'Generated',
    'Modules',
    'hermes',
    'Tests',
  ])
  await stagePassthroughPackage(macosStageRoot, join(nativeDirectory, 'nitro-ui-layout'), getDir('nitro-ui-layout'), [
    'Package.swift',
    'Sources',
    'Generated',
    'include',
    'CMakeLists.txt',
  ])
  await stageSwiftPackage(macosStageRoot, join(nativeDirectory, 'layout-provider'), getDir(config.layoutEngine), true)
  await stagePassthroughPackage(macosStageRoot, join(nativeDirectory, 'nitro-networking'), getDir('nitro-networking'), [
    'Package.swift',
    'Sources',
    'nitrogen/generated',
    'third-party',
  ])
  await stageNitroUICore(macosStageRoot, join(nativeDirectory, 'nitro-ui-core'), getDir('nitro-ui-core'), overlayRoot)
  await stageOverlayWithGenerated(macosStageRoot, {
    destinationDir: join(nativeDirectory, 'nitro-ui-renderer'),
    installedDir: getDir('nitro-ui-renderer'),
    overlayDir: join(overlayRoot, 'nitro-ui-renderer'),
    macSourceRelative: 'Sources/NitroUIRendererMac',
  })
  await stageOverlayWithGenerated(macosStageRoot, {
    destinationDir: join(nativeDirectory, 'nitro-ui-navigation'),
    installedDir: getDir('nitro-ui-navigation'),
    overlayDir: join(overlayRoot, 'nitro-ui-navigation'),
    macSourceRelative: 'Sources/NitroUINavigationMac',
  })
  await stageNitroUIRuntime(macosStageRoot, join(nativeDirectory, 'nitro-ui-runtime'), getDir('nitro-ui-runtime'), overlayRoot)
  await stageNitroUIDev(macosStageRoot, join(nativeDirectory, 'nitro-ui-dev'), getDir('nitro-ui-dev'), overlayRoot)

  for (const module of appleModules) {
    expectedNative.add(module.wrapper)
    const destination = join(nativeDirectory, module.wrapper)
    if (module.overlay && module.packageName === 'nitro-ui-glass') {
      await stageOverlayWithGenerated(macosStageRoot, {
        destinationDir: destination,
        installedDir: module.directory,
        overlayDir: join(overlayRoot, 'nitro-ui-glass'),
        macSourceRelative: 'macos',
      })
    } else if (module.packageName === 'nitro-ui-widgets') {
      expectedNative.add('nitro-ui-swiftui')
      const swiftUI = packageDirectory('nitro-ui-swiftui', [module.directory, ...searchRoots])
      await stageWidgetPackage(macosStageRoot, join(nativeDirectory, 'nitro-ui-swiftui'), swiftUI, join(overlayRoot, 'nitro-ui-swiftui'), ['ios'])
      await stageWidgetPackage(macosStageRoot, destination, module.directory, join(overlayRoot, 'nitro-ui-widgets'), ['ios', 'extension'])
    } else {
      const overlays = Object.entries(MODULE_ENTRY_OVERLAYS[module.packageName] ?? {})
      await stageSwiftPackage(
        macosStageRoot,
        destination,
        module.directory,
        false,
        module.forced ? macOSPlatformClause(config.minimumMacOS) : undefined,
        Object.fromEntries(overlays.map(([entry, overlay]) => [entry, join(overlayRoot, overlay)])),
      )
    }
  }

  await pruneUnexpectedEntries(macosStageRoot, nativeDirectory, expectedNative)
  const widgets = await prepareWidgets({
    root: root,
    config: config,
    modules: appleModules,
    networkingDirectory: getDir('nitro-networking'),
    envFile: options.envFile,
  })
  await writeNitroUIAppPackage(appPackageDirectory, appleModules, includeDev, config.minimumMacOS, widgets)

  if (clean) {
    await rm(join(macosStageRoot, 'build'), { recursive: true, force: true })
  }

  if (options.quiet !== true) {
    console.log(prepareSummary(config.name, appleModules.length, discovery.skipped.length))
  }

  return {
    config: config,
    includedModules: appleModules,
    nativeDirectory: nativeDirectory,
    widgets: widgets,
  }
}
