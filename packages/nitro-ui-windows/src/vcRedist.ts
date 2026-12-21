import { readdir, readFile } from 'node:fs/promises'
import { win32 } from 'node:path'
import { compareVersions, parseVersion } from './toolchain'

/** `Microsoft.VC143.CRT` (Visual Studio 2022), `Microsoft.VC145.CRT` (Visual Studio 2026): the C++ runtime's redist folder. */
const CRT_FOLDER = /^Microsoft\.VC(\d+)\.CRT$/i

/** The newest C++ runtime folder among the entries of a redist `x64` folder, by its toolset number. */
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

/** The C++ runtime DLL folder under a redist directory (`VCToolsRedistDir`), or undefined when it has none. */
export async function crtDirectory(redistDirectory: string): Promise<string | undefined> {
  const x64 = win32.join(redistDirectory, 'x64')
  const entries = await readdir(x64).catch(() => [] as string[])
  const folder = pickCrtFolder(entries)
  return folder === undefined ? undefined : win32.join(x64, folder)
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
  const msvc = win32.join(installationPath, 'VC', 'Redist', 'MSVC')
  const folders = await readdir(msvc).catch(() => [] as string[])
  const defaultFile = await readFile(win32.join(installationPath, 'VC', 'Auxiliary', 'Build', 'Microsoft.VCRedistVersion.default.txt'), 'utf8').catch(() => undefined)
  const version = pickRedistVersion(defaultFile, folders)
  return version === undefined ? undefined : win32.join(msvc, version)
}
