import { readFile, realpath } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { z } from 'zod'
import { directoryExists, fileExists, isMissingFile } from '#tooling/files'
import { readPackageManifest, tryPackageDirectory } from '#tooling/packageDirectory'
import { parseConfigContents } from './config'
import { verifyDesktopPackageVersion } from './versions'

const identifier = z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/)

/** The parts of a package's nitro.json the Windows pass reads; the rest is passed to nitrogen as it is. */
export const nitroJsonSchema = z.object({
  $schema: z.string().optional(),
  environment: z.literal('bare').optional(),
  cxxNamespace: z.array(identifier).min(1),
  apple: z.object({ moduleName: identifier }).passthrough().optional(),
  android: z.object({ cxxLibName: identifier }).passthrough().optional(),
  ignorePaths: z.array(z.string()).optional(),
}).passthrough()

export type NitroJson = z.infer<typeof nitroJsonSchema>

export interface WindowsModule {
  packageName: string
  /** The installed package, links resolved. */
  directory: string
  /** The C++ library name, such as `NitroUIRenderer`. */
  lib: string
  /** The C++ namespace below `margelo::nitro`, such as `renderer`. */
  namespace: string
  nitroJson: NitroJson
  /** Part of NitroUI itself, rather than an app dependency or local module. */
  framework: boolean
  /** Built, linked and registered in Debug builds only (NitroUI's dev tools). */
  debugOnly?: boolean
}

export interface SkippedModule {
  packageName: string
  reason: string
}

/** NitroUI's own packages with specs, in dependency order. */
export const FRAMEWORK_MODULES = ['nitro-ui-core', 'nitro-ui-renderer', 'nitro-ui-navigation', 'nitro-networking'] as const

/**
 * NitroUI's dev tools (the dev bundle loader, error sheet, dev menu): part of every app's Debug build, and of no
 * Release build. They come with nitro-ui-windows, so an app doesn't depend on them itself.
 */
export const DEBUG_MODULES = ['nitro-ui-dev'] as const

/**
 * Packages with a nitro.json that the Windows build doesn't link as app modules: the Debug-only dev tools (linked as
 * DEBUG_MODULES instead), the CLI packages, and nitro-ui-swiftui, which only widgets use (linked with nitro-ui-widgets).
 */
export const NEVER_LINKED = new Set(['nitro-ui-dev', 'nitro-ui-macos', 'nitro-ui-swiftui', 'nitro-ui-windows'])

// The desktop package keeps its config out of mobile autolinking. Only its staged Windows copy gets a nitro.json.
function nitroConfigName(packageName: string): string {
  return packageName === 'nitro-ui-desktop' ? 'nitro-macos.json' : 'nitro.json'
}

async function readNitroJson(directory: string, packageName: string): Promise<NitroJson | undefined> {
  const path = join(directory, nitroConfigName(packageName))
  let contents: string
  try {
    contents = await readFile(path, 'utf8')
  } catch (error) {
    if (isMissingFile(error)) return undefined
    throw error
  }
  return parseConfigContents(path, contents, nitroJsonSchema)
}

export function cxxLibName(nitroJson: NitroJson): string {
  const name = nitroJson.android?.cxxLibName ?? nitroJson.apple?.moduleName
  if (name === undefined) throw new Error('nitro.json has neither android.cxxLibName nor apple.moduleName.')
  return name
}

async function toModule(packageName: string, directory: string, framework: boolean): Promise<WindowsModule | undefined> {
  const nitroJson = await readNitroJson(directory, packageName)
  if (nitroJson === undefined) return undefined
  return {
    packageName: packageName,
    directory: await realpath(directory),
    lib: cxxLibName(nitroJson),
    namespace: nitroJson.cxxNamespace.join('::'),
    nitroJson: nitroJson,
    framework: framework,
  }
}

const appManifestSchema = z.object({
  dependencies: z.record(z.string(), z.string()).optional(),
  optionalDependencies: z.record(z.string(), z.string()).optional(),
})

/** nitro-ui-swiftui, whose view trees nitro-ui-widgets passes to native code. The app itself doesn't depend on it. */
async function widgetTreeModule(widgets: WindowsModule, root: string): Promise<WindowsModule> {
  const directory = tryPackageDirectory('nitro-ui-swiftui', [widgets.directory, root])
  const module = directory === undefined ? undefined : await toModule('nitro-ui-swiftui', directory, false)
  if (module === undefined) throw new Error('nitro-ui-widgets needs nitro-ui-swiftui, which is not installed. Run `bun install`.')
  return module
}

/** Directories matching the app's `modules` patterns (app.json, `Modules/*` by default) that are packages. */
async function localModuleDirectories(root: string, patterns: readonly string[]): Promise<string[]> {
  const directories: string[] = []
  for (const pattern of patterns) {
    const glob = new Bun.Glob(`${pattern.replace(/\/+$/, '')}/package.json`)
    for await (const match of glob.scan({ cwd: root, onlyFiles: true })) {
      directories.push(join(root, dirname(match)))
    }
  }
  return directories.sort()
}

/**
 * The packages the Windows nitrogen pass runs on: NitroUI's own, then the app's direct dependencies and local modules
 * that have a Nitro config, adjusted by `nativeModules` in windows/config.json. Every app module links on Windows: classes
 * without a Windows implementation get throwing stubs, so a module only fails when JS calls it.
 */
export async function discoverModules(options: {
  root: string
  searchRoots: string[]
  modulePatterns: readonly string[]
  include: readonly string[]
  exclude: readonly string[]
}): Promise<{ modules: WindowsModule[]; skipped: SkippedModule[] }> {
  const { root, searchRoots } = options
  const modules: WindowsModule[] = []
  const skipped: SkippedModule[] = []
  const seen = new Set<string>()
  const excluded = new Set(options.exclude)

  for (const name of FRAMEWORK_MODULES) {
    const directory = tryPackageDirectory(name, searchRoots)
    if (directory === undefined) throw new Error(`Cannot find required package "${name}". Run \`bun install\`.`)
    const module = await toModule(name, directory, true)
    if (module === undefined) throw new Error(`${name} has no nitro.json.`)
    modules.push(module)
    seen.add(name)
  }
  for (const name of DEBUG_MODULES) {
    const directory = tryPackageDirectory(name, searchRoots)
    if (directory === undefined) throw new Error(`Cannot find required package "${name}". Run \`bun install\`.`)
    const module = await toModule(name, directory, true)
    if (module === undefined) throw new Error(`${name} has no nitro.json.`)
    modules.push({ ...module, debugOnly: true })
    seen.add(name)
  }

  const candidates: { packageName: string; directory: string; forced: boolean }[] = []
  const manifestPath = join(root, 'package.json')
  if (await fileExists(manifestPath)) {
    const manifest = appManifestSchema.parse(await readPackageManifest(manifestPath))
    for (const name of Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies }).sort()) {
      const directory = tryPackageDirectory(name, [root])
      if (directory !== undefined) candidates.push({ packageName: name, directory: directory, forced: false })
    }
  }
  for (const directory of await localModuleDirectories(root, options.modulePatterns)) {
    const name = z.object({ name: z.string() }).safeParse(await readPackageManifest(join(directory, 'package.json')))
    candidates.push({ packageName: name.success ? name.data.name : basename(directory), directory: directory, forced: false })
  }
  for (const name of options.include) {
    const directory = tryPackageDirectory(name, [root])
    if (directory === undefined) throw new Error(`windows/config.json nativeModules.include lists "${name}", which isn't installed.`)
    candidates.push({ packageName: name, directory: directory, forced: true })
  }

  for (const candidate of candidates) {
    if (seen.has(candidate.packageName)) continue
    seen.add(candidate.packageName)
    if ((await directoryExists(candidate.directory)) === false) continue
    if (excluded.has(candidate.packageName)) {
      if (await fileExists(join(candidate.directory, nitroConfigName(candidate.packageName)))) {
        skipped.push({ packageName: candidate.packageName, reason: 'listed in nativeModules.exclude' })
      }
      continue
    }
    if (NEVER_LINKED.has(candidate.packageName) && candidate.forced === false) continue
    const module = await toModule(candidate.packageName, candidate.directory, false)
    if (module === undefined) {
      if (candidate.forced) throw new Error(`windows/config.json nativeModules.include lists "${candidate.packageName}", which has no ${nitroConfigName(candidate.packageName)}.`)
      continue
    }
    if (module.nitroJson.environment !== 'bare') {
      skipped.push({ packageName: candidate.packageName, reason: `its ${nitroConfigName(candidate.packageName)} is not a bare (React Native free) module` })
      continue
    }
    if (modules.some((existing) => existing.lib === module.lib)) {
      skipped.push({ packageName: candidate.packageName, reason: `another module already uses the C++ library name ${module.lib}` })
      continue
    }
    if (module.packageName === 'nitro-ui-desktop') await verifyDesktopPackageVersion(module.directory)
    if (module.packageName === 'nitro-ui-widgets') modules.push(await widgetTreeModule(module, root))
    modules.push(module)
  }
  return { modules: modules, skipped: skipped }
}
