#!/usr/bin/env bun
/**
 * Packs a publishable package, or stages it for `npm publish`.
 *
 * Desktop CLI packages import the private `@nitro-ui-desktop/tooling` workspace package through their `#tooling/*`
 * subpath import. The staged copy gets the tooling's sources in `src/shared/` and the alias pointed there, so the
 * tarball resolves nothing from the workspace. Other packages are staged unchanged.
 *
 *   bun scripts/pack.ts <package-dir> [--destination <dir>] [--dry-run]
 *   bun scripts/pack.ts <package-dir> --stage <empty-or-missing-dir>
 */
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'

const TOOLING_ALIAS = '#tooling/*'
const TOOLING_PACKAGE = '@nitro-ui-desktop/tooling'
const STAGED_TOOLING_DIRECTORY = 'src/shared'
const toolingDirectory = resolve(import.meta.dir, '../packages/desktop-tooling')

const dependencyMapSchema = z.record(z.string(), z.string())
const manifestSchema = z.object({
  name: z.string(),
  imports: z.record(z.string(), z.unknown()).optional(),
  scripts: dependencyMapSchema.optional(),
  dependencies: dependencyMapSchema.optional(),
  devDependencies: dependencyMapSchema.optional(),
  peerDependencies: dependencyMapSchema.optional(),
  optionalDependencies: dependencyMapSchema.optional(),
})

/** The manifest as written, so rewriting it keeps every field and their order, and the fields this script reads. */
interface Manifest {
  raw: Record<string, unknown>
  fields: z.infer<typeof manifestSchema>
}

async function readManifest(directory: string): Promise<Manifest> {
  const raw = z.record(z.string(), z.unknown()).parse(JSON.parse(await readFile(join(directory, 'package.json'), 'utf8')))
  return { raw: raw, fields: manifestSchema.parse(raw) }
}

async function assertEmptyOrMissing(directory: string): Promise<void> {
  const entries = await readdir(directory).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return []
    throw error
  })
  if (entries.length > 0) throw new Error(`${directory} is not empty. Stage into a new directory.`)
}

/** Copies the tooling's sources into the staged package and returns its manifest rewritten to use them. */
async function bundleTooling(stage: string, manifest: Manifest): Promise<Record<string, unknown>> {
  const { name, dependencies, devDependencies, imports, scripts } = manifest.fields
  const tooling = await readManifest(toolingDirectory)
  for (const [dependency, version] of Object.entries(tooling.fields.dependencies ?? {})) {
    if (dependencies?.[dependency] !== version) {
      throw new Error(`${name} must depend on ${dependency}@${version}: the shared tooling copied into its tarball imports it.`)
    }
  }

  const target = join(stage, STAGED_TOOLING_DIRECTORY)
  await assertEmptyOrMissing(target)
  await copyTracked(join(toolingDirectory, 'src'), target)

  const stagedDevDependencies = { ...devDependencies }
  delete stagedDevDependencies[TOOLING_PACKAGE]
  const stagedScripts = { ...scripts }
  // The package's own prepack refuses to pack, so only staged copies can be packed.
  delete stagedScripts.prepack
  return {
    ...manifest.raw,
    imports: { ...imports, [TOOLING_ALIAS]: `./${STAGED_TOOLING_DIRECTORY}/*.ts` },
    scripts: stagedScripts,
    devDependencies: stagedDevDependencies,
  }
}

function assertNoWorkspaceSpecifiers(manifest: Record<string, unknown>): void {
  const fields = manifestSchema.parse(manifest)
  for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'] as const) {
    for (const [name, specifier] of Object.entries(fields[field] ?? {})) {
      if (specifier.startsWith('workspace:')) {
        throw new Error(`${fields.name} ${field} has ${name}@${specifier}, which won't resolve outside the workspace.`)
      }
    }
  }
}

/**
 * Git-tracked files under `directory` and their parent folders, relative to it, so a dirty checkout can't leak
 * untracked files into a tarball. `undefined` outside a git checkout, such as an unpacked source archive.
 */
function trackedPaths(directory: string): Set<string> | undefined {
  // In English, to tell a folder outside a checkout from a git that failed in one.
  const result = Bun.spawnSync(['git', 'ls-files', '-z'], { cwd: directory, env: { ...process.env, LC_ALL: 'C' }, stdout: 'pipe', stderr: 'pipe' })
  if (result.exitCode !== 0) {
    const problem = result.stderr.toString().trim()
    if (problem.includes('not a git repository')) return undefined
    throw new Error(`git could not list the tracked files in ${directory}: ${problem}`)
  }
  const paths = new Set<string>()
  for (const file of result.stdout.toString().split('\0')) {
    if (file === '') continue
    const parts = file.split('/')
    for (let index = 1; index <= parts.length; index += 1) paths.add(parts.slice(0, index).join(sep))
  }
  return paths
}

/** Copies `source` to `target` without untracked files and `node_modules`. */
async function copyTracked(source: string, target: string): Promise<void> {
  const tracked = trackedPaths(source)
  await cp(source, target, {
    recursive: true,
    filter: (path) => {
      const relativePath = relative(source, path)
      if (relativePath.split(sep)[0] === 'node_modules') return false
      return tracked === undefined || relativePath === '' || tracked.has(relativePath)
    },
  })
}

/** Copies `packageDirectory` into `stage` and makes it self-contained. */
export async function stagePackage(packageDirectory: string, stage: string): Promise<void> {
  await assertEmptyOrMissing(stage)
  await copyTracked(resolve(packageDirectory), stage)

  const manifest = await readManifest(stage)
  if (manifest.fields.imports?.[TOOLING_ALIAS] === undefined) {
    assertNoWorkspaceSpecifiers(manifest.raw)
    return
  }
  const staged = await bundleTooling(stage, manifest)
  assertNoWorkspaceSpecifiers(staged)
  await writeFile(join(stage, 'package.json'), `${JSON.stringify(staged, undefined, 2)}\n`)
}

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      destination: { type: 'string' },
      stage: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
    },
  })
  const [packageDirectory] = positionals
  if (packageDirectory === undefined || positionals.length !== 1) {
    throw new Error('Usage: bun scripts/pack.ts <package-dir> [--destination <dir>] [--dry-run] | --stage <dir>')
  }

  if (values.stage !== undefined) {
    await stagePackage(packageDirectory, resolve(values.stage))
    console.log(`Staged ${packageDirectory} in ${resolve(values.stage)}`)
    return
  }

  const stage = await mkdtemp(join(tmpdir(), 'nitro-ui-pack-'))
  try {
    await stagePackage(packageDirectory, join(stage, 'package'))
    const command = [process.execPath, 'pm', 'pack', '--destination', resolve(values.destination ?? '.')]
    if (values['dry-run']) command.push('--dry-run')
    const status = await Bun.spawn(command, { cwd: join(stage, 'package'), stdio: ['ignore', 'inherit', 'inherit'] }).exited
    if (status !== 0) throw new Error(`bun pm pack exited with status ${status}`)
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  try {
    await main()
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  }
}
