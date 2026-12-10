import { lstat, mkdir, readdir, readlink, realpath, rm, stat, symlink, unlink } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { displayPath, isMissingFile } from '#tooling/files'
import { isInsidePath, sameWindowsPath } from './paths'

/**
 * The link type for staged directories. Junctions need no symlink privilege (no Developer Mode or elevation) and work
 * for directories on any local NTFS volume; other platforms, where the CLI only runs in tests, use directory symlinks.
 */
export function directoryLinkType(platform: NodeJS.Platform = process.platform): 'junction' | 'dir' {
  return platform === 'win32' ? 'junction' : 'dir'
}

function samePath(a: string, b: string): boolean {
  return process.platform === 'win32' ? sameWindowsPath(a, b) : resolve(a) === resolve(b)
}

async function nearestExisting(path: string): Promise<string> {
  let current = resolve(path)
  for (;;) {
    try {
      return await realpath(current)
    } catch (error) {
      if (isMissingFile(error) === false) throw error
    }
    const parent = dirname(current)
    if (parent === current) return current
    current = parent
  }
}

/**
 * Throws unless `path` is inside `stageRoot`, both as written and once links are resolved. Staging deletes and replaces
 * entries, and a linked parent would otherwise point those deletes into node_modules or the app's sources.
 */
export async function assertInsideStage(path: string, stageRoot: string): Promise<void> {
  if (isInsidePath(path, stageRoot) === false) {
    throw new Error(`Internal error: ${displayPath(path)} is outside ${displayPath(stageRoot)}.`)
  }
  const [real, realRoot] = await Promise.all([nearestExisting(path), nearestExisting(stageRoot)])
  if (isInsidePath(real, realRoot) === false) {
    throw new Error(`${displayPath(path)} resolves to ${real}, outside ${displayPath(stageRoot)}. Delete ${displayPath(stageRoot)} and run the command again.`)
  }
}

/**
 * Throws when `directory` (once links are resolved) is inside a `node_modules` directory below `appRoot`. The CLI only
 * reads installed packages; everything it writes goes to `.nitro/windows/` or `windows/build/`.
 */
export async function assertNotInNodeModules(directory: string, appRoot: string): Promise<void> {
  const [real, realRoot] = await Promise.all([nearestExisting(directory), nearestExisting(appRoot)])
  const fromRoot = relative(realRoot, real)
  if (fromRoot.split(sep).includes('node_modules')) {
    throw new Error(`Refusing to write to ${real}: it is inside node_modules.`)
  }
}

/**
 * Points `path` (inside `stageRoot`) at the directory `target` with a junction, replacing whatever is there. An existing
 * link is only unlinked, never followed, so replacing it can't touch the directory it pointed at.
 */
export async function linkDirectory(path: string, target: string, stageRoot: string): Promise<'created' | 'unchanged' | 'replaced'> {
  if (isInsidePath(path, stageRoot) === false) {
    throw new Error(`Internal error: ${displayPath(path)} is outside ${displayPath(stageRoot)}.`)
  }
  const absoluteTarget = resolve(target)
  const targetInformation = await stat(absoluteTarget).catch((error: unknown) => {
    if (isMissingFile(error)) throw new Error(`Cannot link ${displayPath(path)}: ${absoluteTarget} does not exist.`)
    throw error
  })
  if (targetInformation.isDirectory() === false) {
    throw new Error(`Cannot link ${displayPath(path)}: ${absoluteTarget} is not a directory.`)
  }

  let replaced = false
  try {
    const existing = await lstat(path)
    await assertInsideStage(dirname(path), stageRoot)
    if (existing.isSymbolicLink()) {
      const previous = resolve(dirname(path), await readlink(path))
      if (samePath(previous, absoluteTarget)) return 'unchanged'
      await unlink(path)
    } else {
      await rm(path, { recursive: true, force: true })
    }
    replaced = true
  } catch (error) {
    if (isMissingFile(error) === false) throw error
  }
  await mkdir(dirname(path), { recursive: true })
  await assertInsideStage(dirname(path), stageRoot)
  await symlink(absoluteTarget, path, directoryLinkType())
  return replaced ? 'replaced' : 'created'
}

/** Deletes `path` inside `stageRoot`. Links inside it are removed, not followed. */
export async function removeStaged(path: string, stageRoot: string): Promise<void> {
  try {
    await lstat(path)
  } catch (error) {
    if (isMissingFile(error)) return
    throw error
  }
  await assertInsideStage(dirname(path), stageRoot)
  await rm(path, { recursive: true, force: true })
}

/** Deletes every entry of `directory` (inside `stageRoot`) whose name isn't in `keep`. */
export async function pruneEntries(directory: string, keep: ReadonlySet<string>, stageRoot: string): Promise<string[]> {
  let entries: string[]
  try {
    entries = await readdir(directory)
  } catch (error) {
    if (isMissingFile(error)) return []
    throw error
  }
  await assertInsideStage(directory, stageRoot)
  const removed: string[] = []
  for (const entry of entries) {
    if (keep.has(entry)) continue
    await rm(join(directory, entry), { recursive: true, force: true })
    removed.push(entry)
  }
  return removed
}
