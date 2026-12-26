import { createHash } from 'node:crypto'
import { cp, mkdir, readdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative, sep } from 'node:path'
import { z } from 'zod'
import { directoryExists, fileExists, isMissingFile } from '#tooling/files'
import { runQuiet } from '#tooling/run'
import { withoutLines } from '#tooling/toolOutput'
import type { WindowsModule } from './modules'
import { rewriteSpecForWindows, type RewrittenClass } from './specRewrite'
import { assertNotInNodeModules, linkDirectory, removeStaged } from './staging'

/** nitrogen's progress lines, which say nothing on success. */
export const nitrogenOutput = withoutLines(
  /Loading nitro\.json config/,
  /Generated \d+\/\d+ HybridObjects?\b/,
  /Your code is in /,
  /(?:Added|Removed|Updated) \d+ files/,
)

/** Bump when the rewrite or the kept outputs change, so cached passes rerun. */
const PASS_VERSION = 1

/** nitrogen's outputs the Windows build compiles: the shared C++ and the plain C++ bindings, never JNI or Swift. */
export const KEPT_OUTPUTS = ['shared/c++', 'android/c++', 'android/include'] as const

async function walk(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') files.push(...(await walk(path)))
    } else if (entry.isFile()) {
      files.push(path)
    }
  }
  return files.sort()
}

/** The node_modules directory an installed package resolves its dependencies from. */
export async function dependencyDirectory(module: Pick<WindowsModule, 'packageName' | 'directory'>, appRoot: string): Promise<string> {
  const real = await realpath(module.directory)
  const levels = module.packageName.startsWith('@') ? 2 : 1
  let parent = real
  for (let level = 0; level < levels; level++) parent = dirname(parent)
  if (basename(parent) === 'node_modules') return parent
  // In an isolated workspace install a linked package (such as nitro-ui-desktop) can see nitro-core even when
  // the app cannot. A local module without its own copy still resolves through the app's node_modules.
  const local = join(real, 'node_modules')
  if (await directoryExists(join(local, 'nitro-core'))) return local
  return join(await realpath(appRoot), 'node_modules')
}

/**
 * Makes `directory` a node_modules of junctions: one per package in `installed` (the node_modules the package resolves
 * from), except that packages an earlier pass rewrote point at their rewritten workspace instead.
 */
export async function stageNodeModules(
  directory: string,
  installed: string,
  rewritten: readonly Pick<PassResult, 'module' | 'workspace'>[],
  stageRoot: string,
): Promise<void> {
  await mkdir(directory, { recursive: true })
  const overrides = new Map(rewritten.map((pass) => [pass.module.packageName, pass.workspace]))
  const link = (name: string, target: string) => linkDirectory(join(directory, ...name.split('/')), target, stageRoot)
  for (const entry of await readdir(installed, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const path = join(installed, entry.name)
    if ((await directoryExists(path)) === false) continue
    const scoped = [...overrides.keys()].filter((name) => name.startsWith(`${entry.name}/`))
    if (entry.name.startsWith('@') && scoped.length > 0) {
      for (const child of await readdir(path)) {
        const name = `${entry.name}/${child}`
        if (overrides.has(name) === false && (await directoryExists(join(path, child)))) await link(name, join(path, child))
      }
      continue
    }
    if (overrides.has(entry.name) === false) await link(entry.name, path)
  }
  for (const [name, workspace] of overrides) await link(name, workspace)
}

/** The nitro.json the pass gives nitrogen: the package's own, with the Apple block nitrogen's schema requires. */
export function windowsNitroJson(module: WindowsModule): Record<string, unknown> {
  const { nitroJson } = module
  return {
    $schema: nitroJson.$schema,
    environment: nitroJson.environment ?? 'bare',
    cxxNamespace: nitroJson.cxxNamespace,
    // nitrogen nightly 137 rejects a config without `apple` even when no spec targets iOS. After the rewrite nothing
    // does, so its Apple output is an empty autolinking shell the pass drops.
    apple: nitroJson.apple ?? { moduleName: module.lib },
    android: { namespace: nitroJson.cxxNamespace, ...nitroJson.android, cxxLibName: module.lib },
    ignorePaths: [...new Set([...(nitroJson.ignorePaths ?? []), '**/node_modules'])],
  }
}

export interface PassResult {
  module: WindowsModule
  /** `.nitro/windows/generated/<lib>`, with nitrogen's C++ outputs in the layout nitrogen writes them. */
  generatedDirectory: string
  /** `.nitro/windows/codegen/<lib>`: the rewritten package nitrogen ran on. */
  workspace: string
  /** The hash of everything the pass read, including the passes it resolved. */
  inputs: string
  classes: RewrittenClass[]
  reused: boolean
}

const reportSchema = z.object({
  inputs: z.string(),
  classes: z.array(z.object({ name: z.string(), implementation: z.string().optional(), decorator: z.string(), dropped: z.array(z.string()).optional() })),
})

async function inputsHash(module: WindowsModule, nitrogenVersion: string): Promise<string> {
  const hash = createHash('sha256')
  hash.update(JSON.stringify({ pass: PASS_VERSION, nitrogen: nitrogenVersion, nitroJson: windowsNitroJson(module) }))
  for (const entry of ['package.json', 'tsconfig.json']) {
    const path = join(module.directory, entry)
    if (await fileExists(path)) hash.update(`\0${entry}\0`).update(await readFile(path))
  }
  const sources = join(module.directory, 'src')
  if (await directoryExists(sources)) {
    for (const file of await walk(sources)) {
      hash.update(`\0${relative(module.directory, file).split(sep).join('/')}\0`).update(await readFile(file))
    }
  }
  return hash.digest('hex')
}

/**
 * Runs the Windows nitrogen pass for one package:
 *
 * 1. copies its `package.json`, `tsconfig.json` and `src/` to `.nitro/windows/codegen/<lib>/`, with a `node_modules` of
 *    junctions to the packages it resolves (`nitro-core`, sibling packages), where the packages already rewritten point
 *    at their rewritten workspaces: a navigation view extends the renderer's View, and nitrogen requires a base class
 *    to use the same language as the spec extending it;
 * 2. rewrites each `.nitro.ts` spec's `@iOS`/`@Android` decorators to one C++ `@Android` (see `rewriteSpecForWindows`);
 * 3. writes a nitro.json (keeping the `apple` block nitrogen requires) and runs the pinned nitrogen;
 * 4. keeps only the C++ outputs, in `.nitro/windows/generated/<lib>/`, and checks none of them include JNI.
 *
 * Reuses the previous outputs while the package and nitrogen are unchanged.
 */
export async function runNitrogenPass(options: {
  module: WindowsModule
  appRoot: string
  stageRoot: string
  nitrogenEntry: string
  nitrogenVersion: string
  /** Packages rewritten by earlier passes, which this one resolves to their rewritten workspaces. */
  rewritten?: readonly PassResult[]
  clean?: boolean
  verbose?: boolean
}): Promise<PassResult> {
  const { module, appRoot, stageRoot } = options
  const rewritten = options.rewritten ?? []
  const generatedDirectory = join(stageRoot, 'generated', module.lib)
  const workspace = join(stageRoot, 'codegen', module.lib)
  const reportPath = join(generatedDirectory, 'pass.json')
  const inputs = createHash('sha256')
    .update(await inputsHash(module, options.nitrogenVersion))
    .update(rewritten.map((pass) => pass.inputs).join('\0'))
    .digest('hex')

  if (options.clean !== true && (await directoryExists(join(workspace, 'nitrogen', 'generated')))) {
    try {
      const report = reportSchema.parse(JSON.parse(await readFile(reportPath, 'utf8')))
      if (report.inputs === inputs) {
        return { module: module, generatedDirectory: generatedDirectory, workspace: workspace, inputs: inputs, classes: report.classes, reused: true }
      }
    } catch (error) {
      if (isMissingFile(error) === false && (error instanceof SyntaxError || error instanceof z.ZodError) === false) throw error
    }
  }

  await removeStaged(workspace, stageRoot)
  await mkdir(workspace, { recursive: true })
  await assertNotInNodeModules(workspace, appRoot)
  await stageNodeModules(join(workspace, 'node_modules'), await dependencyDirectory(module, appRoot), rewritten, stageRoot)
  for (const entry of ['package.json', 'tsconfig.json', 'src']) {
    const from = join(module.directory, entry)
    if (await fileExists(from)) await cp(from, join(workspace, entry))
    else if (await directoryExists(from)) {
      await cp(from, join(workspace, entry), {
        recursive: true,
        filter: (path) => relative(from, path).split(/[\\/]/).includes('node_modules') === false,
      })
    }
  }

  const classes: RewrittenClass[] = []
  const specFiles = (await directoryExists(join(workspace, 'src'))) ? (await walk(join(workspace, 'src'))).filter((path) => path.endsWith('.nitro.ts')) : []
  for (const file of specFiles) {
    const rewrite = rewriteSpecForWindows(await readFile(file, 'utf8'), { fileName: relative(workspace, file), cxxLibName: module.lib })
    if (rewrite.classes.length === 0) continue
    classes.push(...rewrite.classes)
    await writeFile(file, rewrite.code)
  }
  await writeFile(join(workspace, 'nitro.json'), `${JSON.stringify(windowsNitroJson(module), undefined, 2)}\n`)

  const generatedOutput = join(workspace, 'nitrogen', 'generated')
  await runQuiet([process.execPath, options.nitrogenEntry, workspace, '--out', generatedOutput, '--log-level', 'warning'], {
    cwd: workspace,
    verbose: options.verbose,
    filter: nitrogenOutput,
  })

  await removeStaged(generatedDirectory, stageRoot)
  await mkdir(generatedDirectory, { recursive: true })
  for (const entry of KEPT_OUTPUTS) {
    const from = join(generatedOutput, entry)
    if (await directoryExists(from)) await cp(from, join(generatedDirectory, entry), { recursive: true })
  }
  const androidOutput = join(generatedOutput, 'android')
  if (await directoryExists(androidOutput)) {
    for (const name of await readdir(androidOutput)) {
      if (name.endsWith('OnLoad.cpp')) await cp(join(androidOutput, name), join(generatedDirectory, 'android', name))
    }
  }

  const jni: string[] = []
  for (const file of await walk(generatedDirectory)) {
    if (/#include\s*<(?:fbjni|jni)[/.>]/.test(await readFile(file, 'utf8'))) jni.push(relative(generatedDirectory, file))
  }
  if (jni.length > 0) {
    throw new Error(`The Windows nitrogen pass for ${module.packageName} produced JNI code in:\n${jni.map((file) => `  ${file}`).join('\n')}`)
  }
  await writeFile(reportPath, `${JSON.stringify({ inputs: inputs, classes: classes }, undefined, 2)}\n`)
  return { module: module, generatedDirectory: generatedDirectory, workspace: workspace, inputs: inputs, classes: classes, reused: false }
}
