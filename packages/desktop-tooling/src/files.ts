import { lstat, mkdir, readFile, readlink, realpath, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'

/** A path relative to the current directory when it is inside it, for shorter messages. */
export function displayPath(path: string): string {
  const fromCwd = relative(process.cwd(), path)
  return fromCwd === '' || fromCwd.startsWith('..') || isAbsolute(fromCwd) ? path : fromCwd
}

export function isMissingFile(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

export async function fileExists(path: string): Promise<boolean> {
  try {
    const information = await stat(path)
    return information.isFile()
  } catch (error) {
    if (isMissingFile(error)) return false
    throw error
  }
}

export async function directoryExists(path: string): Promise<boolean> {
  try {
    const information = await stat(path)
    return information.isDirectory()
  } catch (error) {
    if (isMissingFile(error)) return false
    throw error
  }
}

export async function pathExists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch (error) {
    if (isMissingFile(error)) return false
    throw error
  }
}

export async function writeChanged(path: string, contents: string): Promise<boolean> {
  try {
    const previous = await readFile(path, 'utf8')
    if (previous === contents) return false
  } catch (error) {
    if (isMissingFile(error) === false) throw error
  }
  const parent = dirname(path)
  await mkdir(parent, { recursive: true })
  await writeFile(path, contents)
  return true
}

/**
 * Throws unless `directory` really is inside `stageRoot` once symlinks are resolved. Staging deletes and replaces entries,
 * and a symlinked parent (such as a link left by an older layout) would otherwise point those deletes into node_modules.
 */
export async function assertInsideStage(directory: string, stageRoot: string): Promise<void> {
  const [real, realRoot] = await Promise.all([realpath(directory), realpath(stageRoot)])
  if (real !== realRoot && real.startsWith(`${realRoot}${sep}`) === false) {
    throw new Error(`${displayPath(directory)} resolves to ${real}, outside ${displayPath(stageRoot)}. Delete ${displayPath(stageRoot)} and run the command again.`)
  }
}

/** Points `path`, inside `stageRoot`, at `target`, replacing whatever is there. */
export async function linkPath(path: string, target: string, stageRoot: string): Promise<void> {
  const absoluteTarget = resolve(target)
  try {
    const existing = await lstat(path)
    await assertInsideStage(dirname(path), stageRoot)
    if (existing.isSymbolicLink()) {
      const previous = await readlink(path)
      const parent = dirname(path)
      const previousTarget = resolve(parent, previous)
      if (previousTarget === absoluteTarget) return
      await unlink(path)
    } else {
      await rm(path, { recursive: true, force: true })
    }
  } catch (error) {
    if (isMissingFile(error) === false) throw error
  }
  const parent = dirname(path)
  await assertInsideStage(await nearestExistingDirectory(parent), stageRoot)
  await mkdir(parent, { recursive: true })
  await symlink(absoluteTarget, path)
}

async function nearestExistingDirectory(directory: string): Promise<string> {
  let current = directory
  while ((await directoryExists(current)) === false) {
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  return current
}
