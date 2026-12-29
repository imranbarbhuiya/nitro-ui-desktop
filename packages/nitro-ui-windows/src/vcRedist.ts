import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { WindowsArch } from './arch'
import { compareVersions, parseVersion } from './toolchain'

// Paths are joined with the platform's own path module: on Windows, where this runs, that is win32; elsewhere the unit
// tests lay out the same tree with it.

/** `Microsoft.VC143.CRT` (Visual Studio 2022), `Microsoft.VC145.CRT` (Visual Studio 2026): the C++ runtime's redist folder. */
const CRT_FOLDER = /^Microsoft\.VC(\d+)\.CRT$/i

/** The newest C++ runtime folder among the entries of a redist `x64` or `arm64` folder, by its toolset number. */
export function pickCrtFolder(entries: readonly string[]): string | undefined {
  let best: { name: string; toolset: number } | undefined
  for (const name of entries) {
    const match = CRT_FOLDER.exec(name)
    if (match?.[1] === undefined) continue
    const toolset = Number(match[1])
    if (best === undefined || toolset > best.toolset) best = { name: name, toolset: toolset }
  }
  return best?.name
}

/** The C++ runtime DLL folder for `arch` under a redist directory (`VCToolsRedistDir`), or undefined when it has none. */
export async function crtDirectory(redistDirectory: string, arch: WindowsArch): Promise<string | undefined> {
  const archDirectory = join(redistDirectory, arch)
  const entries = await readdir(archDirectory).catch(() => [] as string[])
  const folder = pickCrtFolder(entries)
  return folder === undefined ? undefined : join(archDirectory, folder)
}

/**
 * The redist version a Visual Studio instance uses: the one its `Microsoft.VCRedistVersion.default.txt` names (as
 * VsDevCmd sets `VCToolsRedistDir`), else the newest folder under `VC\Redist\MSVC`.
 */
export function pickRedistVersion(defaultFile: string | undefined, folders: readonly string[]): string | undefined {
  const named = defaultFile?.trim()
  if (named !== undefined && named !== '' && folders.includes(named)) return named
  return folders.filter((folder) => /^\d+(\.\d+)+$/.test(folder) && parseVersion(folder) !== undefined).sort(compareVersions).pop()
}

/** `VCToolsRedistDir` for a Visual Studio instance, without running VsDevCmd (for `doctor`). */
export async function visualStudioRedistDirectory(installationPath: string): Promise<string | undefined> {
  const msvc = join(installationPath, 'VC', 'Redist', 'MSVC')
  const folders = await readdir(msvc).catch(() => [] as string[])
  const defaultFile = await readFile(join(installationPath, 'VC', 'Auxiliary', 'Build', 'Microsoft.VCRedistVersion.default.txt'), 'utf8').catch(() => undefined)
  const version = pickRedistVersion(defaultFile, folders)
  return version === undefined ? undefined : join(msvc, version)
}
