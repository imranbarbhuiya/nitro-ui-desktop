import { posix, win32 } from 'node:path'

/** `\\?\C:\x` and `\\?\UNC\server\share` as plain paths, the form `realpath` and most tools print. */
function withoutLongPathPrefix(path: string): string {
  if (path.startsWith('\\\\?\\UNC\\')) return `\\\\${path.slice(8)}`
  if (path.startsWith('\\\\?\\')) return path.slice(4)
  return path
}

/**
 * A Windows path in one comparable form: absolute, backslashes, no `.`/`..` segments or trailing separator (except a
 * drive root), lower case. Windows paths are case-insensitive, and the same directory can come back with `c:` or `C:`,
 * forward slashes, or a `\\?\` prefix depending on which API produced it.
 */
export function comparableWindowsPath(path: string): string {
  let normalized = win32.resolve(withoutLongPathPrefix(path.replaceAll('/', '\\')))
  if (normalized.length > 3 && normalized.endsWith('\\')) normalized = normalized.slice(0, -1)
  return normalized.toLowerCase()
}

/** Whether two Windows paths name the same location. */
export function sameWindowsPath(a: string, b: string): boolean {
  return comparableWindowsPath(a) === comparableWindowsPath(b)
}

/** Whether `child` is `parent` or inside it. Compares case-insensitively with Windows rules when `platform` is `win32`. */
export function isInsidePath(child: string, parent: string, platform: NodeJS.Platform = process.platform): boolean {
  if (platform === 'win32') {
    const c = comparableWindowsPath(child)
    const p = comparableWindowsPath(parent)
    if (c === p) return true
    return c.startsWith(p.endsWith('\\') ? p : `${p}\\`)
  }
  const c = posix.resolve(child)
  const p = posix.resolve(parent)
  return c === p || c.startsWith(p === '/' ? p : `${p}/`)
}

/** A path as CMake wants it: forward slashes, which CMake accepts on Windows and never treats as escapes. */
export function toCMakePath(path: string): string {
  return withoutLongPathPrefix(path).replaceAll('\\', '/')
}

/** `value` as a quoted CMake argument. Backslashes, quotes, `$` and `;` would otherwise be escapes, variables, or list separators. */
export function cmakeQuote(value: string): string {
  return `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('$', '\\$').replaceAll(';', '\\;')}"`
}
