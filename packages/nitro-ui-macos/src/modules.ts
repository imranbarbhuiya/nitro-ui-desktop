import { createHash } from 'node:crypto'
import { copyFile, readFile, readdir, realpath, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, dirname, extname, join, relative, sep } from 'node:path'
import { z } from 'zod'
import { fileExists, isMissingFile, writeChanged } from '#tooling/files'
import { packageDirectory, readPackageManifest, tryPackageDirectory } from '#tooling/packageDirectory'
import { run } from '#tooling/run'
import { SUPPORTED_NITRO_CORE_VERSION } from '#tooling/versions'
import { parseConfigContents } from './config'

const identifier = z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/)
const versionSchema = z.object({ version: z.string() })
const packageNameSchema = z.object({ name: z.string() })
const dependencySchema = z.record(z.string(), z.string())
const appDependenciesSchema = z.object({
  dependencies: dependencySchema.optional(),
  optionalDependencies: dependencySchema.optional(),
})
const bareModuleSchema = z.object({ environment: z.literal('bare') })
const moduleSchema = bareModuleSchema.extend({
  cxxNamespace: z.array(identifier).min(1),
  apple: z.object({ moduleName: identifier }),
})

const FRAMEWORK_PACKAGES = new Set([
  'nitro-hermes',
  'nitro-ui-layout',
  'nitro-ui-layout-starlight',
  'nitro-ui-layout-yoga',
  'nitro-ui-core',
  'nitro-ui-dev',
  'nitro-networking',
  'nitro-ui-renderer',
  'nitro-ui-navigation',
  'nitro-ui-runtime',
  // nitro-ui-widgets brings it along, and only the widget extension links it.
  'nitro-ui-swiftui',
  'nitro-ui-macos',
])

/** Optional upstream packages whose Mac native sources are supplied by nitro-ui-macos overlays. */
const OVERLAY_MODULES = new Set(['nitro-ui-glass', 'nitro-ui-widgets'])

/**
 * Mac replacements for top-level directories of upstream native modules, by package name and entry, relative to
 * nitro-ui-macos's `native/`. The rest of the module, including its `Package.swift`, links as it is.
 */
export const MODULE_ENTRY_OVERLAYS: Record<string, Record<string, string>> = {
  'nitro-links': { ios: 'nitro-links/ios' },
  'nitro-mmkv': { ios: 'nitro-mmkv/ios' },
}

export interface DiscoveredMacModule {
  packageName: string
  directory: string
  name: string
  wrapper: string
  namespace: string
  source: 'dependency' | 'configured'
  overlay: boolean
  /** Listed in `nativeModules.include`, so it's linked even if its manifest doesn't declare macOS. */
  forced: boolean
}

/** Package names from `nativeModules` in macos/config.json. */
interface NativeModuleOverrides {
  include: string[]
  exclude: string[]
}

export interface SkippedMacModule {
  packageName: string
  name: string
  directory: string
  reason: string
}

interface ModuleDiscoveryResult {
  included: DiscoveredMacModule[]
  skipped: SkippedMacModule[]
}

// Strips Swift line comments and block comments while respecting string literals.
function stripSwiftComments(source: string): string {
  let result = ''
  let i = 0
  let inString = false
  let blockDepth = 0

  while (i < source.length) {
    const ch = source[i]
    const next = source[i + 1]

    if (blockDepth > 0) {
      if (ch === '/' && next === '*') {
        blockDepth++
        i += 2
        continue
      }
      if (ch === '*' && next === '/') {
        blockDepth--
        i += 2
        continue
      }
      if (ch === '\n') result += '\n'
      i++
      continue
    }

    if (inString) {
      if (ch === '\\' && next !== undefined) {
        i += 2
        continue
      }
      if (ch === '"') {
        result += '"'
        inString = false
      }
      i++
      continue
    }

    if (ch === '"') {
      inString = true
      result += ch
      i++
      continue
    }

    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') {
        i++
      }
      continue
    }

    if (ch === '/' && next === '*') {
      blockDepth = 1
      i += 2
      continue
    }

    result += ch ?? ''
    i++
  }

  return result
}

/**
 * Checks whether a SwiftPM `Package.swift` manifest explicitly declares macOS support in its `platforms: [...]` list.
 */
export function packageDeclaresMacOS(manifestContents: string): boolean {
  const cleaned = stripSwiftComments(manifestContents)
  const platformsPattern = /\bplatforms\s*:\s*\[/g
  let match = platformsPattern.exec(cleaned)
  while (match !== null) {
    let index = match.index + match[0].length
    let depth = 1
    let body = ''
    while (index < cleaned.length && depth > 0) {
      const ch = cleaned[index]
      if (ch === '[') depth++
      else if (ch === ']') depth--
      if (depth > 0 && ch !== undefined) body += ch
      index++
    }
    if (/(?:SupportedPlatform)?\.macOS\s*\(/.test(body)) {
      return true
    }
    match = platformsPattern.exec(cleaned)
  }
  return false
}

const iosOnlyFrameworks = ['UIKit', 'MessageUI', 'CarPlay']
const iosOnlyImport = new RegExp(
  `^\\s*(?:(?:@\\w+|public|package|internal|fileprivate|private)\\s+)*import\\s+(?:(?:class|struct|enum|protocol|func|typealias)\\s+)?(${iosOnlyFrameworks.join('|')})\\b` +
  `|^\\s*(?:#\\s*(?:import|include)\\s*<|@import\\s+)(${iosOnlyFrameworks.join('|')})\\b`,
)

/** The iOS-only framework a Swift or Objective-C file imports outside of any `#if`, where a module can't be excluding it on macOS. */
export function unconditionalIOSImport(source: string): string | undefined {
  let depth = 0
  for (const line of source.split('\n')) {
    if (/^\s*#\s*if/.test(line)) depth++
    else if (/^\s*#\s*endif\b/.test(line)) depth--
    else if (depth === 0) {
      const match = iosOnlyImport.exec(line)
      if (match !== null) return match[1] ?? match[2]
    }
  }
  return undefined
}

const nonSourceDirectories = new Set(['node_modules', 'nitrogen', 'android', 'example', 'examples', 'Tests', 'tests'])

/**
 * NitroUI's module template declares macOS in every Package.swift, so a module supports macOS only if its sources also
 * build there. `replaced` names top-level entries that a Mac overlay replaces, which aren't checked.
 */
async function findIOSOnlyImport(
  directory: string,
  replaced: ReadonlySet<string> = new Set(),
): Promise<{ file: string; framework: string } | undefined> {
  const entries = await readdir(directory, { withFileTypes: true })
  for (const entry of entries) {
    const path = join(directory, entry.name)
    if (replaced.has(entry.name)) continue
    if (entry.isDirectory()) {
      if (entry.name.startsWith('.') || nonSourceDirectories.has(entry.name)) continue
      const found = await findIOSOnlyImport(path)
      if (found !== undefined) return found
    } else if (['.swift', '.m', '.mm', '.h'].includes(extname(entry.name))) {
      const framework = unconditionalIOSImport(await readFile(path, 'utf8'))
      if (framework !== undefined) return { file: path, framework: framework }
    }
  }
  return undefined
}

/** Adds macOS to a manifest that doesn't declare it, for a module listed in `nativeModules.include`. */
export function addMacOSPlatform(manifestContents: string, platform: string): string {
  if (packageDeclaresMacOS(manifestContents)) return manifestContents
  const patched = manifestContents.replace(/\bplatforms\s*:\s*\[/, (match) => `${match}${platform}, `)
  if (packageDeclaresMacOS(patched) === false) throw new Error('Package.swift has no platforms list to add macOS to.')
  return patched
}

async function findDependencyManifest(name: string, searchPaths: string[]): Promise<string | undefined> {
  for (const searchPath of searchPaths) {
    const path = join(searchPath, name, 'package.json')
    if (await fileExists(path)) return path
  }
  return undefined
}

async function findNitroConfigFile(directory: string): Promise<string | undefined> {
  const standard = join(directory, 'nitro.json')
  const macOnly = join(directory, 'nitro-macos.json')
  const [hasStandard, hasMacOnly] = await Promise.all([fileExists(standard), fileExists(macOnly)])
  if (hasStandard && hasMacOnly) {
    const [standardContents, macOnlyContents] = await Promise.all([readFile(standard, 'utf8'), readFile(macOnly, 'utf8')])
    // Only local modules get the temporary copy; never touch installed packages.
    if (directory.split(sep).includes('node_modules') === false && standardContents === macOnlyContents) {
      // The copy generateMacModules stages for nitrogen, left behind by a prepare that was killed. Upstream
      // `nitro-ui prepare` would autolink the macOS-only module on iOS and Android while it stays.
      await rm(standard, { force: true })
      return macOnly
    }
  }
  if (hasStandard) return standard
  if (hasMacOnly) return macOnly
  return undefined
}

async function findCandidateDirectories(
  root: string,
  patterns: string[],
): Promise<Map<string, { source: 'dependency' | 'configured'; packageName: string }>> {
  const manifestPath = join(root, 'package.json')
  const manifestContents = await readPackageManifest(manifestPath)
  const { dependencies, optionalDependencies } = appDependenciesSchema.parse(manifestContents)
  const require = createRequire(manifestPath)
  const directories = new Map<string, { source: 'dependency' | 'configured'; packageName: string }>()
  const dependencyNames = Object.keys({ ...dependencies, ...optionalDependencies })

  for (const name of dependencyNames) {
    const searchPaths = require.resolve.paths(`${name}/package.json`) ?? []
    let packagePath = await findDependencyManifest(name, searchPaths)
    if (packagePath === undefined) {
      const resolvedDir = tryPackageDirectory(name, [root])
      if (resolvedDir !== undefined) {
        const candidate = join(resolvedDir, 'package.json')
        if (await fileExists(candidate)) {
          packagePath = candidate
        }
      }
    }
    if (packagePath === undefined) {
      if (optionalDependencies?.[name] !== undefined) continue
      throw new Error(`Cannot find app dependency ${name}. Install dependencies before preparing the app.`)
    }
    const directory = dirname(packagePath)
    const configPath = await findNitroConfigFile(directory)
    if (configPath === undefined) continue
    const packageContents = await readPackageManifest(packagePath)
    const installed = packageNameSchema.parse(packageContents)
    if (FRAMEWORK_PACKAGES.has(installed.name)) continue
    const canonicalDirectory = await realpath(directory)
    directories.set(canonicalDirectory, { source: 'dependency', packageName: installed.name })
  }

  for (const pattern of patterns) {
    for (const filename of ['nitro.json', 'nitro-macos.json']) {
      const configPattern = join(pattern, filename)
      const glob = new Bun.Glob(configPattern)
      for await (const path of glob.scan({ cwd: root, absolute: true })) {
        const directory = dirname(path)
        const canonicalDirectory = await realpath(directory)
        if (directories.has(canonicalDirectory)) continue
        let pkgName = directory
        const pkgJson = join(directory, 'package.json')
        if (await fileExists(pkgJson)) {
          const pkgContents = await readPackageManifest(pkgJson)
          const parsedPkg = packageNameSchema.safeParse(pkgContents)
          if (parsedPkg.success) {
            if (FRAMEWORK_PACKAGES.has(parsedPkg.data.name)) continue
            pkgName = parsedPkg.data.name
          }
        }
        directories.set(canonicalDirectory, { source: 'configured', packageName: pkgName })
      }
    }
  }

  return directories
}

export async function discoverMacModules(
  root: string,
  patterns: string[],
  overrides: NativeModuleOverrides = { include: [], exclude: [] },
): Promise<ModuleDiscoveryResult> {
  const candidates = await findCandidateDirectories(root, patterns)
  const sortedDirectories = Array.from(candidates.keys()).sort()

  const names = new Set<string>()
  const namespaces = new Set<string>()
  const included: DiscoveredMacModule[] = []
  const skipped: SkippedMacModule[] = []

  for (const directory of sortedDirectories) {
    const entry = candidates.get(directory)
    if (entry === undefined) continue
    const configPath = await findNitroConfigFile(directory)
    if (configPath === undefined) continue
    const contents = await readFile(configPath, 'utf8')
    if (entry.source === 'dependency') {
      const bare = bareModuleSchema.safeParse(parseConfigContents(configPath, contents, z.unknown()))
      if (bare.success === false) continue
    }
    const config = parseConfigContents(configPath, contents, moduleSchema)
    const name = config.apple.moduleName
    if (overrides.exclude.includes(entry.packageName)) {
      skipped.push({
        packageName: entry.packageName,
        name: name,
        directory: directory,
        reason: 'excluded in macos/config.json',
      })
      continue
    }
    const namespace = config.cxxNamespace.join('::')
    const wrapper = `app-${name.toLowerCase()}`
    if (name.startsWith('NitroUI') || name.startsWith('NitroModules') || names.has(wrapper) || namespaces.has(namespace)) {
      throw new Error(`Native module ${configPath} must have a unique module name and C++ namespace, distinct from the framework.`)
    }
    names.add(wrapper)
    namespaces.add(namespace)

    const forced = overrides.include.includes(entry.packageName)

    const isOverlay = OVERLAY_MODULES.has(entry.packageName)
    if (isOverlay) {
      included.push({
        packageName: entry.packageName,
        directory: directory,
        name: name,
        wrapper: wrapper,
        namespace: namespace,
        source: entry.source,
        overlay: true,
        forced: false,
      })
      continue
    }

    const packageSwiftPath = join(directory, 'Package.swift')
    if ((await fileExists(packageSwiftPath)) === false) {
      skipped.push({
        packageName: entry.packageName,
        name: name,
        directory: directory,
        reason: 'no Package.swift found',
      })
      continue
    }

    const manifestContents = await readFile(packageSwiftPath, 'utf8')
    if (forced === false && packageDeclaresMacOS(manifestContents) === false) {
      skipped.push({
        packageName: entry.packageName,
        name: name,
        directory: directory,
        reason: 'Package.swift does not declare macOS support. To try it anyway, add it to nativeModules.include in macos/config.json',
      })
      continue
    }

    const replacedEntries = new Set(Object.keys(MODULE_ENTRY_OVERLAYS[entry.packageName] ?? {}))
    const iosImport = forced ? undefined : await findIOSOnlyImport(directory, replacedEntries)
    if (iosImport !== undefined) {
      skipped.push({
        packageName: entry.packageName,
        name: name,
        directory: directory,
        reason: `${relative(directory, iosImport.file)} imports ${iosImport.framework}, which macOS doesn't have`,
      })
      continue
    }

    included.push({
      packageName: entry.packageName,
      directory: directory,
      name: name,
      wrapper: wrapper,
      namespace: namespace,
      source: entry.source,
      overlay: false,
      forced: forced,
    })
  }

  return { included: included, skipped: skipped }
}

const SOURCE_PATTERN = new Bun.Glob('**/*.{ts,tsx}')

/** The module's TypeScript sources, sorted, without descending into its node_modules or generated code. */
async function moduleSources(directory: string): Promise<string[]> {
  const sources: string[] = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'nitrogen') continue
    if (entry.isDirectory()) {
      for await (const path of SOURCE_PATTERN.scan({ cwd: join(directory, entry.name) })) sources.push(`${entry.name}/${path}`)
    } else if (SOURCE_PATTERN.match(entry.name)) {
      sources.push(entry.name)
    }
  }
  return sources.sort()
}

export async function generateMacModules(options: {
  root: string
  searchRoots: string[]
  modules: DiscoveredMacModule[]
  clean: boolean
}): Promise<void> {
  const { root, searchRoots, modules, clean } = options
  const nitrogen = packageDirectory('nitrogen', searchRoots)
  const nitrogenManifest = await readFile(join(nitrogen, 'package.json'), 'utf8')
  const generator = join(nitrogen, 'bin/nitrogen.js')

  for (const module of modules) {
    const generated = join(module.directory, 'nitrogen/generated')
    const generatedManifest = join(generated, 'hybrid-classes.json')
    const hasGenerated = await fileExists(generatedManifest)

    const moduleCoreDir = tryPackageDirectory('nitro-core', [module.directory, ...searchRoots])
    if (moduleCoreDir !== undefined) {
      const moduleCoreContents: unknown = await Bun.file(join(moduleCoreDir, 'package.json')).json()
      const moduleCoreManifest = versionSchema.parse(moduleCoreContents)
      if (moduleCoreManifest.version !== SUPPORTED_NITRO_CORE_VERSION) {
        throw new Error(
          `${module.name} resolves nitro-core@${moduleCoreManifest.version}. ` +
          `Update its dependency to ${SUPPORTED_NITRO_CORE_VERSION} and run \`bun install\`.`,
        )
      }
    }

    const isInsideNodeModules = module.directory.includes('/node_modules/') || module.directory.includes('\\node_modules\\')
    if ((module.source === 'dependency' || isInsideNodeModules) && hasGenerated) {
      // Dependencies ship pre-generated bindings; avoid mutating node_modules or workspace packages.
      continue
    }

    const nitroConfigPath = await findNitroConfigFile(module.directory)
    if (nitroConfigPath === undefined) {
      if (hasGenerated) continue
      throw new Error(`Module ${module.name} at ${module.directory} has no nitro.json or nitro-macos.json and no pre-generated nitrogen/generated bindings.`)
    }
    const configFilename = basename(nitroConfigPath)

    const hash = createHash('sha256')
    hash.update(nitrogenManifest)
    const sources = await moduleSources(module.directory)
    const inputs = [configFilename, 'package.json', ...sources]
    for (const input of inputs) {
      const path = join(module.directory, input)
      if ((await fileExists(path)) === false) continue
      const contents = await readFile(path, 'utf8')
      hash.update(input)
      hash.update(contents)
    }
    const fingerprint = hash.digest('hex')
    const marker = join(root, '.nitro/macos/codegen', `${module.wrapper}.sha256`)
    let previous: string | undefined
    try {
      previous = await readFile(marker, 'utf8')
    } catch (error) {
      if (isMissingFile(error) === false) throw error
    }
    if (clean || previous !== fingerprint || hasGenerated === false) {
      // Upstream nitrogen declares --config but still reads ./nitro.json; stage a temporary copy for nitro-macos.json modules.
      const tempConfigPath = configFilename === 'nitro.json' ? undefined : join(module.directory, 'nitro.json')
      if (tempConfigPath !== undefined) {
        await copyFile(nitroConfigPath, tempConfigPath)
      }
      try {
        await run([process.execPath, generator, '.', '--out', generated], { cwd: module.directory })
      } finally {
        if (tempConfigPath !== undefined) {
          await rm(tempConfigPath, { force: true })
        }
      }
      await writeChanged(marker, fingerprint)
    }
  }
}
