import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { fileExists, isMissingFile, pathExists } from './files'
import { readPackageManifest } from './packageDirectory'

/** The parts of an app's package.json that `init` reads; the rest is kept as it is. */
export const appManifestSchema = z.object({
  name: z.string().optional(),
  scripts: z.record(z.string(), z.string()).optional(),
}).passthrough()

export interface InitResult {
  created: string[]
  skipped: string[]
}

export async function writeIfMissing(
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

export async function copyIfMissing(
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

/** Appends the `entries` the app's .gitignore lacks. Returns whether it changed the file. */
export async function updateGitignore(root: string, entries: readonly string[]): Promise<boolean> {
  const gitignorePath = join(root, '.gitignore')
  let existing = ''
  try {
    existing = await readFile(gitignorePath, 'utf8')
  } catch (error) {
    if (isMissingFile(error) === false) throw error
  }
  const existingLines = new Set(existing.split(/\r?\n/).map((line) => line.trim()))
  const missing = entries.filter((entry) => existingLines.has(entry) === false)
  if (missing.length === 0) return false
  const separator = existing.length === 0 || existing.endsWith('\n') ? '' : '\n'
  const updated = `${existing}${separator}${missing.join('\n')}\n`
  await writeFile(gitignorePath, updated)
  return true
}

export interface AgentsSection {
  /** The `##` heading text, such as `macOS`. */
  heading: string
  /** The skill the section links to, relative to the app root. */
  skillPath: string
  /** The whole section, starting with its heading. */
  contents: string
}

/**
 * Adds `section` to the app's AGENTS.md, creating the file when it is missing. Leaves the file alone when it already
 * has the heading or links the skill.
 */
export async function updateAgentsMd(
  root: string,
  section: AgentsSection,
  result: InitResult,
): Promise<'created' | 'updated' | 'unchanged'> {
  const agentsPath = join(root, 'AGENTS.md')
  let existing: string | undefined
  try {
    existing = await readFile(agentsPath, 'utf8')
  } catch (error) {
    if (isMissingFile(error) === false) throw error
  }
  if (existing === undefined) {
    await writeFile(agentsPath, `# NitroUI app\n\n${section.contents}`)
    result.created.push('AGENTS.md')
    return 'created'
  }
  const heading = new RegExp(`^##\\s+${RegExp.escape(section.heading)}\\s*$`, 'im')
  if (heading.test(existing) || existing.includes(section.skillPath)) {
    return 'unchanged'
  }
  const body = existing.trimEnd()
  await writeFile(agentsPath, body.length === 0 ? `# NitroUI app\n\n${section.contents}` : `${body}\n\n${section.contents}`)
  return 'updated'
}

/** Adds the `desired` scripts the app's package.json lacks, never replacing one. Returns the names it added. */
export async function updatePackageScripts(root: string, desired: Readonly<Record<string, string>>): Promise<string[]> {
  const manifestPath = join(root, 'package.json')
  if ((await fileExists(manifestPath)) === false) return []
  const raw = await readPackageManifest(manifestPath)
  const manifest = appManifestSchema.parse(raw)
  const scripts: Record<string, string> = { ...(manifest.scripts ?? {}) }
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
