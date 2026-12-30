#!/usr/bin/env bun
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, join, relative, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { z } from 'zod'
import { MAC_CORE_OVERRIDES, SHARED_CORE_TARGETS, SHARED_DEV_SWIFT_FILES, SHARED_RUNTIME_SWIFT_FILES, SHARED_RUNTIME_TARGETS } from '../../packages/nitro-ui-macos/src/prepare'
import { SUPPORTED_NITRO_UI_VERSION } from '../../packages/desktop-tooling/src/versions'

const repoRoot = resolve(import.meta.dir, '../..')
const macNativeRoot = join(repoRoot, 'packages/nitro-ui-macos/native')

export const UPSTREAM_PACKAGES = [
  'nitro-ui-core',
  'nitro-links',
  'nitro-ui-runtime',
  'nitro-networking',
  'nitro-mmkv',
  'nitro-ui-dev',
  'nitro-ui-glass',
  'nitro-ui-navigation',
  'nitro-ui-renderer',
  'nitro-ui-bundler',
  'nitro-hermes',
  'nitro-ui-layout',
  'nitro-ui-layout-starlight',
  'nitro-ui-layout-yoga',
  'nitro-ui-harness',
  'nitro-ui-swiftui',
  'nitro-ui-widgets',
] as const

/** What `nitro-ui-macos test` calls or relies on: the host's options, how it finds files, and how the app side launches and reloads. */
const HARNESS_FILES = [
  'src/host/index.ts',
  'src/host/runHarness.ts',
  'src/host/findTestFiles.ts',
  'src/host/server.ts',
  'src/runner.ts',
] as const

/** The bundler files the desktop CLIs replace, or call with their own options. */
export const BUNDLER_FILES = [
  'src/bundle.ts',
  'src/inlinePlatform.ts',
  'src/dev.ts',
  'src/release.ts',
  'src/resolveOptions.ts',
] as const

const PackageJsonSchema = z.object({
  name: z.string().optional(),
  version: z.string().optional(),
  dependencies: z.record(z.string(), z.string()).optional(),
  peerDependencies: z.record(z.string(), z.string()).optional(),
})

interface ExtractedPackage {
  name: string
  version: string
  directory: string | undefined
}

interface FileDiff {
  added: string[]
  removed: string[]
  changed: string[]
}

interface SpecMemberInfo {
  key: string
  signature: string
  file: string
}

function parseCliArgs(argv: string[]): { targetVersion: string; baseVersion: string } {
  let targetVersion: string | undefined
  let baseVersion = SUPPORTED_NITRO_UI_VERSION

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === undefined) continue
    if (arg === '--help' || arg === '-h') {
      console.log(
        [
          'Usage: bun scripts/macos/check-upstream.ts <target-version> [--from <base-version>]',
          '',
          `Compares npm tarballs for NitroUI packages against --from (default: ${SUPPORTED_NITRO_UI_VERSION}).`,
          'Exits non-zero when Mac bump work is required, and 0 when no relevant changes exist.',
        ].join('\n'),
      )
      process.exit(0)
    }
    if (arg === '--from') {
      const next = argv[i + 1]
      if (next === undefined || next.startsWith('-')) {
        throw new Error('--from requires a NitroUI version (for example: --from 0.2.1).')
      }
      baseVersion = next
      i += 1
      continue
    }
    if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`)
    }
    if (targetVersion === undefined) {
      targetVersion = arg
    } else {
      throw new Error(`Unexpected extra argument: ${arg}`)
    }
  }

  if (targetVersion === undefined) {
    throw new Error('Missing target NitroUI version. Example: bun scripts/macos/check-upstream.ts 0.5.0 --from 0.4.0')
  }

  return { targetVersion: targetVersion, baseVersion: baseVersion }
}

async function fetchAndExtractTarball(
  pkgName: string,
  version: string,
  destRoot: string,
): Promise<ExtractedPackage> {
  const url = `https://registry.npmjs.org/${pkgName}/-/${pkgName}-${version}.tgz`
  const response = await fetch(url)
  if (response.status === 404) {
    return { name: pkgName, version: version, directory: undefined }
  }
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${response.status} ${response.statusText}`)
  }

  const tarPath = join(destRoot, `${pkgName}-${version}.tgz`)
  const extractDir = join(destRoot, `${pkgName}-${version}`)
  await mkdir(extractDir, { recursive: true })
  const bytes = new Uint8Array(await response.arrayBuffer())
  await writeFile(tarPath, bytes)

  const proc = Bun.spawn(['tar', '-xzf', tarPath, '-C', extractDir, '--strip-components=1'], {
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const exitCode = await proc.exited
  if (exitCode !== 0) {
    const stderr = await new Response(proc.stderr).text()
    throw new Error(`Failed to extract ${tarPath}: ${stderr.trim()}`)
  }

  return { name: pkgName, version: version, directory: extractDir }
}

async function listAllFiles(rootDir: string, currentDir: string = rootDir): Promise<string[]> {
  if (!existsSync(currentDir)) return []
  const entries = await readdir(currentDir, { withFileTypes: true })
  const out: string[] = []
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue
    const full = join(currentDir, entry.name)
    if (entry.isDirectory()) {
      const nested = await listAllFiles(rootDir, full)
      for (const item of nested) out.push(item)
    } else if (entry.isFile()) {
      out.push(relative(rootDir, full).replace(/\\/g, '/'))
    }
  }
  out.sort()
  return out
}

async function sha256File(filePath: string): Promise<string> {
  const content = await readFile(filePath)
  return createHash('sha256').update(content).digest('hex')
}

async function readNitroCoreVersion(pkgDir: string): Promise<string | undefined> {
  const manifestPath = join(pkgDir, 'package.json')
  if (!existsSync(manifestPath)) return undefined
  const raw: unknown = JSON.parse(await readFile(manifestPath, 'utf8'))
  const parsed = PackageJsonSchema.parse(raw)
  return parsed.dependencies?.['nitro-core'] ?? parsed.peerDependencies?.['nitro-core']
}

function stripTypeScriptComments(source: string): string {
  let out = ''
  let i = 0
  let inSingle = false
  let inDouble = false
  let inTemplate = false
  while (i < source.length) {
    const ch = source[i] ?? ''
    const next = source[i + 1] ?? ''
    if (!inSingle && !inDouble && !inTemplate) {
      if (ch === '/' && next === '/') {
        while (i < source.length && source[i] !== '\n') i += 1
        continue
      }
      if (ch === '/' && next === '*') {
        i += 2
        while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
          if (source[i] === '\n') out += '\n'
          i += 1
        }
        i += 2
        continue
      }
    }
    if (ch === '\\' && (inSingle || inDouble || inTemplate)) {
      out += ch + next
      i += 2
      continue
    }
    if (ch === "'" && !inDouble && !inTemplate) inSingle = !inSingle
    else if (ch === '"' && !inSingle && !inTemplate) inDouble = !inDouble
    else if (ch === '`' && !inSingle && !inDouble) inTemplate = !inTemplate
    out += ch
    i += 1
  }
  return out
}

function extractClassMembersFromSpec(source: string, relFile: string, out: Map<string, SpecMemberInfo>): void {
  const cleaned = stripTypeScriptComments(source)
  const classPattern = /\bclass\s+([A-Za-z_][A-Za-z0-9_]*)[^{]*\{/g
  let match = classPattern.exec(cleaned)
  while (match !== null) {
    const className = match[1]
    if (className === undefined) {
      match = classPattern.exec(cleaned)
      continue
    }
    const bodyStart = match.index + match[0].length
    let depth = 1
    let pos = bodyStart
    while (pos < cleaned.length && depth > 0) {
      const ch = cleaned[pos]
      if (ch === '{') depth += 1
      else if (ch === '}') depth -= 1
      pos += 1
    }
    const body = cleaned.slice(bodyStart, Math.max(bodyStart, pos - 1))

    // Split top-level class members respecting (), <>, {}, [] nesting
    const rawMembers: string[] = []
    let current = ''
    let paren = 0
    let brace = 0
    let bracket = 0
    let angle = 0
    for (let i = 0; i < body.length; i += 1) {
      const ch = body[i] ?? ''
      const prev = i > 0 ? (body[i - 1] ?? '') : ''
      if (ch === '(') paren += 1
      else if (ch === ')') paren = Math.max(0, paren - 1)
      else if (ch === '{') brace += 1
      else if (ch === '}') brace = Math.max(0, brace - 1)
      else if (ch === '[') bracket += 1
      else if (ch === ']') bracket = Math.max(0, bracket - 1)
      else if (ch === '<') angle += 1
      else if (ch === '>' && prev !== '=') angle = Math.max(0, angle - 1)

      if ((ch === '\n' || ch === ';') && paren === 0 && brace === 0 && bracket === 0 && angle === 0) {
        const trimmed = current.trim()
        if (trimmed.length > 0) rawMembers.push(trimmed)
        current = ''
      } else {
        current += ch
      }
    }
    const tail = current.trim()
    if (tail.length > 0) rawMembers.push(tail)

    const memberNamePattern =
      /^(?:(?:public|protected|private|static|readonly|abstract|declare|override|get|set)\s+)*([A-Za-z_][A-Za-z0-9_]*)\s*(?:\??\s*(?:\(|:|<))/
    for (const raw of rawMembers) {
      const normalized = raw.replace(/\s+/g, ' ').trim()
      const memberMatch = memberNamePattern.exec(normalized)
      const memberName = memberMatch?.[1]
      if (memberName === undefined || memberName === 'constructor') continue
      const key = `${className}.${memberName}`
      out.set(key, { key: key, signature: normalized, file: relFile })
    }

    classPattern.lastIndex = pos
    match = classPattern.exec(cleaned)
  }
}

async function collectSpecMembers(pkgDir: string): Promise<Map<string, SpecMemberInfo>> {
  const result = new Map<string, SpecMemberInfo>()
  const files = await listAllFiles(pkgDir)
  const specFiles = files.filter((file) => file.endsWith('.nitro.ts'))

  for (const relFile of specFiles) {
    const fullPath = join(pkgDir, relFile)
    const source = await readFile(fullPath, 'utf8')
    extractClassMembersFromSpec(source, relFile, result)
  }
  return result
}

function isSharedRuntimeSwiftFile(relFile: string): boolean {
  return SHARED_RUNTIME_SWIFT_FILES.some((file) => relFile === `Sources/NitroUIRuntime/${file}`)
}

function isSharedDevSwiftFile(relFile: string): boolean {
  return SHARED_DEV_SWIFT_FILES.some((file) => relFile === `Sources/NitroUIDev/${file}`)
}

function isInTarget(relFile: string, targets: readonly string[]): boolean {
  return targets.some((target) => relFile.startsWith(`Sources/${target}/`))
}

/** Whether the Mac overlay has its own version of the file, at the same path. */
function isReplacedByOverlay(pkgName: string, relFile: string): boolean {
  return existsSync(join(macNativeRoot, pkgName, relFile))
}

export function isLinkedSharedNativeFile(pkgName: string, relFile: string): boolean {
  if (relFile === 'Package.swift') return false
  if (relFile.includes('/android/') || relFile.startsWith('nitrogen/generated/android/')) return false

  switch (pkgName) {
    case 'nitro-ui-core':
      if (isInTarget(relFile, SHARED_CORE_TARGETS)) return true
      if (relFile.startsWith('third-party/')) return true
      if (relFile.startsWith('nitrogen/generated/')) return true
      if (relFile.startsWith('Sources/NitroUICore/')) {
        const fileName = basename(relFile)
        return !MAC_CORE_OVERRIDES.has(fileName)
      }
      return false
    case 'nitro-ui-runtime':
      if (isInTarget(relFile, SHARED_RUNTIME_TARGETS)) return true
      return isSharedRuntimeSwiftFile(relFile)
    case 'nitro-networking':
      return (
        relFile.startsWith('Sources/') ||
        relFile.startsWith('third-party/') ||
        relFile.startsWith('nitrogen/generated/')
      )
    case 'nitro-hermes':
      return relFile.startsWith('Generated/') || relFile.startsWith('Modules/')
    case 'nitro-ui-layout':
      return (
        relFile.startsWith('Sources/') ||
        relFile.startsWith('Generated/') ||
        relFile.startsWith('include/')
      )
    case 'nitro-ui-layout-starlight':
      return relFile.startsWith('Sources/') || relFile.startsWith('include/')
    case 'nitro-ui-layout-yoga':
      return relFile.startsWith('Sources/') || relFile.startsWith('include/') || relFile.startsWith('yoga/')
    case 'nitro-mmkv':
      return relFile.startsWith('cpp/') || relFile.startsWith('nitrogen/generated/')
    case 'nitro-links':
    case 'nitro-ui-renderer':
    case 'nitro-ui-navigation':
    case 'nitro-ui-glass':
      return relFile.startsWith('nitrogen/generated/')
    case 'nitro-ui-dev':
      return relFile.startsWith('nitrogen/generated/') || isSharedDevSwiftFile(relFile)
    case 'nitro-ui-swiftui':
    case 'nitro-ui-widgets':
      // prepare links all of these, except the files the Mac overlay replaces.
      if (relFile.startsWith('nitrogen/generated/')) return true
      return (relFile.startsWith('ios/') || relFile.startsWith('extension/')) && !isReplacedByOverlay(pkgName, relFile)
    default:
      return false
  }
}

export function isUpstreamIOSFile(pkgName: string, relFile: string): boolean {
  // Objective-C++, which the overlay replaces as a whole directory.
  if (pkgName === 'nitro-mmkv') return relFile.startsWith('ios/')
  if (!relFile.endsWith('.swift')) return false
  if (relFile.startsWith('nitrogen/generated/')) return false

  switch (pkgName) {
    case 'nitro-ui-core':
      return relFile.startsWith('Sources/NitroUICore/') && MAC_CORE_OVERRIDES.has(basename(relFile))
    case 'nitro-ui-runtime':
      return relFile.startsWith('Sources/NitroUIRuntime/') && !isSharedRuntimeSwiftFile(relFile)
    case 'nitro-ui-dev':
      return relFile.startsWith('Sources/') && !isSharedDevSwiftFile(relFile)
    case 'nitro-links':
      return relFile.startsWith('ios/')
    case 'nitro-ui-renderer':
    case 'nitro-ui-navigation':
    case 'nitro-ui-glass':
      return relFile.startsWith('Sources/') || relFile.startsWith('ios/')
    case 'nitro-ui-swiftui':
    case 'nitro-ui-widgets':
      return isReplacedByOverlay(pkgName, relFile)
    default:
      return false
  }
}

export async function buildMacCounterpartIndex(): Promise<Map<string, Map<string, string[]>>> {
  const index = new Map<string, Map<string, string[]>>()
  for (const pkgName of ['nitro-ui-core', 'nitro-links', 'nitro-mmkv', 'nitro-ui-runtime', 'nitro-ui-renderer', 'nitro-ui-navigation', 'nitro-ui-dev', 'nitro-ui-glass', 'nitro-ui-swiftui', 'nitro-ui-widgets']) {
    const dir = join(macNativeRoot, pkgName)
    const files = await listAllFiles(dir)
    const byBase = new Map<string, string[]>()
    for (const file of files) {
      if (!/\.(swift|mm)$/.test(file)) continue
      const base = basename(file)
      const relFromRepo = `packages/nitro-ui-macos/native/${pkgName}/${file}`
      const existing = byBase.get(base)
      if (existing === undefined) {
        byBase.set(base, [relFromRepo])
      } else {
        existing.push(relFromRepo)
      }
    }
    index.set(pkgName, byBase)
  }
  return index
}

async function diffFilteredFiles(
  baseDir: string | undefined,
  targetDir: string | undefined,
  predicate: (relFile: string) => boolean,
): Promise<FileDiff> {
  const baseFiles = baseDir === undefined ? [] : (await listAllFiles(baseDir)).filter(predicate)
  const targetFiles = targetDir === undefined ? [] : (await listAllFiles(targetDir)).filter(predicate)
  const baseSet = new Set(baseFiles)
  const targetSet = new Set(targetFiles)

  const added: string[] = []
  const removed: string[] = []
  const changed: string[] = []

  for (const file of targetFiles) {
    if (!baseSet.has(file)) {
      added.push(file)
    } else if (baseDir !== undefined && targetDir !== undefined) {
      const [baseHash, targetHash] = await Promise.all([
        sha256File(join(baseDir, file)),
        sha256File(join(targetDir, file)),
      ])
      if (baseHash !== targetHash) {
        changed.push(file)
      }
    }
  }
  for (const file of baseFiles) {
    if (!targetSet.has(file)) {
      removed.push(file)
    }
  }

  return { added: added, removed: removed, changed: changed }
}

function formatDiff(pkgName: string, diff: FileDiff, suffix: (file: string) => string = () => ''): string[] {
  return [
    ...diff.added.map((file) => `+ [${pkgName}] ${file}${suffix(file)}`),
    ...diff.changed.map((file) => `~ [${pkgName}] ${file}${suffix(file)}`),
    ...diff.removed.map((file) => `- [${pkgName}] ${file}${suffix(file)}`),
  ]
}

async function main(): Promise<void> {
  const { targetVersion, baseVersion } = parseCliArgs(process.argv.slice(2))
  if (targetVersion === baseVersion) {
    console.log(`NitroUI ${targetVersion} is already supported.`)
    return
  }
  const workDir = await mkdtemp(join(tmpdir(), 'nitro-upstream-check-'))

  try {
    console.log(`Comparing NitroUI npm tarballs: ${baseVersion} -> ${targetVersion}`)

    const [basePackages, targetPackages, macCounterparts] = await Promise.all([
      Promise.all(UPSTREAM_PACKAGES.map((pkg) => fetchAndExtractTarball(pkg, baseVersion, workDir))),
      Promise.all(UPSTREAM_PACKAGES.map((pkg) => fetchAndExtractTarball(pkg, targetVersion, workDir))),
      buildMacCounterpartIndex(),
    ])

    const packageChanges: string[] = []
    const nitroCoreChanges: string[] = []
    const specChanges: string[] = []
    const sharedNativeChanges: string[] = []
    const iosCounterpartChanges: string[] = []
    const packageSwiftChanges: string[] = []
    const bundlerChanges: string[] = []
    const harnessChanges: string[] = []

    for (let i = 0; i < UPSTREAM_PACKAGES.length; i += 1) {
      const pkgName = UPSTREAM_PACKAGES[i]
      const basePkg = basePackages[i]
      const targetPkg = targetPackages[i]
      if (pkgName === undefined || basePkg === undefined || targetPkg === undefined) continue

      if (basePkg.directory === undefined && targetPkg.directory === undefined) {
        continue
      }
      if (basePkg.directory === undefined && targetPkg.directory !== undefined) {
        packageChanges.push(`+ ${pkgName}@${targetVersion} (not published in ${baseVersion})`)
      } else if (basePkg.directory !== undefined && targetPkg.directory === undefined) {
        packageChanges.push(`- ${pkgName}@${baseVersion} (removed in ${targetVersion})`)
      }

      // 1. nitro-core version
      const baseCore = basePkg.directory === undefined ? undefined : await readNitroCoreVersion(basePkg.directory)
      const targetCore = targetPkg.directory === undefined ? undefined : await readNitroCoreVersion(targetPkg.directory)
      if (baseCore !== targetCore) {
        nitroCoreChanges.push(`${pkgName}: ${baseCore ?? '<none>'} -> ${targetCore ?? '<none>'}`)
      }

      // 2. Spec members (.nitro.ts)
      const baseSpecs = basePkg.directory === undefined ? new Map<string, SpecMemberInfo>() : await collectSpecMembers(basePkg.directory)
      const targetSpecs = targetPkg.directory === undefined ? new Map<string, SpecMemberInfo>() : await collectSpecMembers(targetPkg.directory)
      for (const [key, info] of targetSpecs) {
        const prev = baseSpecs.get(key)
        if (prev === undefined) {
          specChanges.push(`+ [${pkgName}] ${key} (${info.file}): ${info.signature}`)
        } else if (prev.signature !== info.signature) {
          specChanges.push(`~ [${pkgName}] ${key} (${info.file})\n    was: ${prev.signature}\n    now: ${info.signature}`)
        }
      }
      for (const [key, prev] of baseSpecs) {
        if (!targetSpecs.has(key)) {
          specChanges.push(`- [${pkgName}] ${key} (${prev.file})`)
        }
      }

      // 3. Shared Swift/C++ files linked by prepare.ts
      const sharedDiff = await diffFilteredFiles(basePkg.directory, targetPkg.directory, (file) =>
        isLinkedSharedNativeFile(pkgName, file),
      )
      sharedNativeChanges.push(...formatDiff(pkgName, sharedDiff))

      // 4. Upstream iOS files + Mac counterpart mapping
      const iosDiff = await diffFilteredFiles(basePkg.directory, targetPkg.directory, (file) =>
        isUpstreamIOSFile(pkgName, file),
      )
      const counterpartMap = macCounterparts.get(pkgName)
      const formatCounterpart = (file: string): string => {
        const matches = counterpartMap?.get(basename(file))
        if (matches !== undefined && matches.length > 0) {
          return ` -> Mac: ${matches.join(', ')}`
        }
        return ' -> Mac: (no matching filename in packages/nitro-ui-macos/native)'
      }
      iosCounterpartChanges.push(...formatDiff(pkgName, iosDiff, formatCounterpart))

      // 5. Package.swift manifests
      const manifestDiff = await diffFilteredFiles(
        basePkg.directory,
        targetPkg.directory,
        (file) => file === 'Package.swift',
      )
      packageSwiftChanges.push(...formatDiff(pkgName, manifestDiff))

      // 6. Bundler files the CLIs replace or call
      if (pkgName === 'nitro-ui-bundler') {
        const bundlerSet = new Set<string>(BUNDLER_FILES)
        const bundlerDiff = await diffFilteredFiles(
          basePkg.directory,
          targetPkg.directory,
          (file) => bundlerSet.has(file),
        )
        bundlerChanges.push(...formatDiff(pkgName, bundlerDiff))
      }

      // 7. Harness files the test command depends on
      if (pkgName === 'nitro-ui-harness') {
        const harnessSet = new Set<string>(HARNESS_FILES)
        const harnessDiff = await diffFilteredFiles(basePkg.directory, targetPkg.directory, (file) => harnessSet.has(file))
        harnessChanges.push(...formatDiff(pkgName, harnessDiff))
      }
    }

    const printSection = (title: string, items: string[]): void => {
      console.log(`\n## ${title} (${items.length})`)
      if (items.length === 0) {
        console.log('  (none)')
        return
      }
      for (const item of items) {
        console.log(`  ${item}`)
      }
    }

    printSection('Package availability changes', packageChanges)
    printSection('nitro-core version changes', nitroCoreChanges)
    printSection('Spec member changes (.nitro.ts)', specChanges)
    printSection('Linked shared Swift/C++ file changes', sharedNativeChanges)
    printSection('Upstream iOS file changes (with Mac counterparts)', iosCounterpartChanges)
    printSection('Package.swift manifest changes', packageSwiftChanges)
    printSection('Changes to bundler files we replace or call', bundlerChanges)
    printSection('Harness file changes (host and runner used by `nitro-ui-macos test`)', harnessChanges)

    const totalChanges =
      packageChanges.length +
      nitroCoreChanges.length +
      specChanges.length +
      sharedNativeChanges.length +
      iosCounterpartChanges.length +
      packageSwiftChanges.length +
      bundlerChanges.length +
      harnessChanges.length

    console.log(`\nSummary: ${totalChanges} relevant upstream change(s) between ${baseVersion} and ${targetVersion}.`)
    if (totalChanges > 0) {
      process.exitCode = 1
    }
  } finally {
    await rm(workDir, { recursive: true, force: true })
  }
}

if (import.meta.main) await main()
