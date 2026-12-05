import { lstat, mkdir, readFile, readlink, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve } from 'node:path'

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

export async function linkPath(path: string, target: string): Promise<void> {
  const absoluteTarget = resolve(target)
  try {
    const existing = await lstat(path)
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
  await mkdir(parent, { recursive: true })
  await symlink(absoluteTarget, path)
}
