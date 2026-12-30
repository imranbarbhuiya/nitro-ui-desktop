import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import { directoryExists, fileExists, isMissingFile } from '#tooling/files'
import { runQuiet } from '#tooling/run'

/** The Windows App SDK release nitro-ui-windows builds against. `windows/config.json` must name the same one. */
export const WINDOWS_APP_SDK_VERSION = '2.7.2'

/** A NuGet package pinned by version and by the SHA-512 of its .nupkg (base64, as NuGet records it in `.nupkg.sha512`). */
export interface PinnedPackage {
  id: string
  version: string
  sha512: string
}

/**
 * The Windows App SDK packages the build needs: the bootstrapper and runtime metadata (Foundation), WinUI 3 and its
 * composition/windowing metadata, WebView2 (which the WinUI metadata references), and the C++/WinRT compiler. Not the
 * `Microsoft.WindowsAppSDK` metapackage, which only pulls in these and packages the build doesn't use (AI, ML, ...).
 */
export const WINDOWS_APP_SDK_PACKAGES: readonly PinnedPackage[] = [
  {
    id: 'Microsoft.WindowsAppSDK.Foundation',
    version: WINDOWS_APP_SDK_VERSION,
    sha512: 'pBCZRBetNJPtOt+cmr4mypX9SQ7ImOHGRRl/t3FMUmsnkcilTZ+bHLVc2ft4jo5jioFbmIeimJGtTkeytwa1RQ==',
  },
  {
    id: 'Microsoft.WindowsAppSDK.WinUI',
    version: WINDOWS_APP_SDK_VERSION,
    sha512: 'TWHD0ZZr/6OaHmB4zJdUJ/hiCpUhoYGrMnGdSkBsa54Q/jIY5ISxB3d4Lq4FRY3y/g4B61I24GZgNCRdWDDjsg==',
  },
  {
    id: 'Microsoft.WindowsAppSDK.InteractiveExperiences',
    version: WINDOWS_APP_SDK_VERSION,
    sha512: 'fS2S5AC8UnjNZLbPQK5G/JdjTjC6wBLHhpBuIirB4Zm0PdAfQMU6tqIpzLbl9xOw8D5nVcNJfM++Y8J/BWQw1Q==',
  },
  {
    id: 'Microsoft.Web.WebView2',
    version: '1.0.3719.77',
    sha512: 'Cpq7EGgijiCN0lg1RlTZuZcRkzyo/USU9cEJMSPh6FG4PLjmTEpJ5NKuJqQ06ONnVVARCcTLf31IjjhFJUrApw==',
  },
  {
    id: 'Microsoft.Windows.CppWinRT',
    version: '3.1.261203.4',
    sha512: 'CcUGbwfbVoFr2w9PRfS5jCpiwv8DpHcPvZf7a/OswDZu62MjEAJQjxAYgcwBgppJhz16OzUCLN+6AIH7O3jpOw==',
  },
]

/** Restored only for apps with nitro-ui-widgets: the Widgets Board's API. */
export const WIDGETS_PACKAGE: PinnedPackage = {
  id: 'Microsoft.WindowsAppSDK.Widgets',
  version: WINDOWS_APP_SDK_VERSION,
  sha512: '7V09G5mZXpUZKCnh5PeriapXnSTG79XC/QaEANhoLx31yfH26BmKqpE1AT5//FLSSE0W7KMAYwsFRArMDEWjIQ==',
}

export function nupkgFileName(pin: Pick<PinnedPackage, 'id' | 'version'>): string {
  return `${pin.id.toLowerCase()}.${pin.version.toLowerCase()}.nupkg`
}

/** nuget.org's flat container URL for a package. */
export function nugetDownloadUrl(pin: Pick<PinnedPackage, 'id' | 'version'>): string {
  const id = pin.id.toLowerCase()
  const version = pin.version.toLowerCase()
  return `https://api.nuget.org/v3-flatcontainer/${id}/${version}/${id}.${version}.nupkg`
}

export function sha512Base64(data: Uint8Array): string {
  return createHash('sha512').update(data).digest('base64')
}

/** Throws unless `data` is the pinned package. */
export function verifyPackageHash(pin: PinnedPackage, data: Uint8Array, source: string): void {
  const actual = sha512Base64(data)
  if (actual !== pin.sha512) {
    throw new Error(
      `${pin.id} ${pin.version} from ${source} has SHA-512 ${actual}, expected ${pin.sha512}. ` +
      'Refusing to use it. Delete the file if it is a broken download and run the command again.',
    )
  }
}

/** Where restored packages are extracted, shared by every app on the machine. `NITRO_UI_WINDOWS_CACHE` overrides it. */
export function packageCacheRoot(env: Record<string, string | undefined> = process.env): string {
  if (env.NITRO_UI_WINDOWS_CACHE !== undefined && env.NITRO_UI_WINDOWS_CACHE !== '') return join(env.NITRO_UI_WINDOWS_CACHE, 'nuget')
  const base = env.LOCALAPPDATA ?? join(homedir(), '.cache')
  return join(base, 'nitro-ui-windows', 'nuget')
}

/** The global NuGet packages folder, which Visual Studio and `dotnet restore` fill; reused to skip a download. */
export function globalNuGetFolder(env: Record<string, string | undefined> = process.env): string {
  if (env.NUGET_PACKAGES !== undefined && env.NUGET_PACKAGES !== '') return env.NUGET_PACKAGES
  return join(env.USERPROFILE ?? homedir(), '.nuget', 'packages')
}

const MARKER = '.nitro-ui-windows.sha512'

export interface RestoreOptions {
  cacheRoot?: string
  nugetFolder?: string
  /** Downloads a URL; replaceable in tests. */
  download?: (url: string) => Promise<Uint8Array>
  log?: (message: string) => void
}

async function defaultDownload(url: string): Promise<Uint8Array> {
  const response = await fetch(url)
  if (response.ok === false) throw new Error(`Downloading ${url} failed: HTTP ${response.status}`)
  return new Uint8Array(await response.arrayBuffer())
}

/** The .nupkg bytes from the global NuGet folder when it has them, otherwise from nuget.org. */
async function fetchPackage(pin: PinnedPackage, options: RestoreOptions): Promise<{ data: Uint8Array; source: string }> {
  const cached = join(options.nugetFolder ?? globalNuGetFolder(), pin.id.toLowerCase(), pin.version.toLowerCase(), nupkgFileName(pin))
  if (await fileExists(cached)) {
    const data = new Uint8Array(await readFile(cached))
    if (sha512Base64(data) === pin.sha512) return { data: data, source: cached }
    options.log?.(`Ignoring ${cached}: its SHA-512 doesn't match the pinned ${pin.id} ${pin.version}.`)
  }
  const url = nugetDownloadUrl(pin)
  options.log?.(`Downloading ${pin.id} ${pin.version}...`)
  return { data: await (options.download ?? defaultDownload)(url), source: url }
}

/** Whether `directory` holds the pinned package, extracted. */
async function isRestored(pin: PinnedPackage, directory: string): Promise<boolean> {
  const marker = await readFile(join(directory, MARKER), 'utf8').catch((error: unknown) => {
    if (isMissingFile(error)) return undefined
    throw error
  })
  return marker?.trim() === pin.sha512
}

/**
 * Makes each pinned package available, extracted, under the cache root, and returns each package's directory by id.
 * A package is only extracted from a .nupkg whose SHA-512 matches its pin, and reused while its marker says so.
 */
export async function restorePackages(pins: readonly PinnedPackage[], options: RestoreOptions = {}): Promise<Map<string, string>> {
  const cacheRoot = options.cacheRoot ?? packageCacheRoot()
  const restored = new Map<string, string>()
  for (const pin of pins) {
    const directory = join(cacheRoot, pin.id.toLowerCase(), pin.version.toLowerCase())
    if (await isRestored(pin, directory)) {
      restored.set(pin.id, directory)
      continue
    }

    const { data, source } = await fetchPackage(pin, options)
    verifyPackageHash(pin, data, source)
    const partial = `${directory}.partial-${process.pid}`
    await rm(partial, { recursive: true, force: true })
    await mkdir(partial, { recursive: true })
    const archive = join(tmpdir(), `nitro-ui-windows-${process.pid}-${nupkgFileName(pin)}`)
    try {
      await writeFile(archive, data)
      await runQuiet([tarExecutable(), '-xf', archive, '-C', partial], { cwd: partial })
      await writeFile(join(partial, MARKER), `${pin.sha512}\n`)
      try {
        await rename(partial, directory)
      } catch {
        // The folder is already there. Only one that isn't the package may go: another command may have restored it
        // meanwhile, and be using it.
        if ((await isRestored(pin, directory)) === false) {
          await rm(directory, { recursive: true, force: true })
          await rename(partial, directory)
        }
      }
    } catch (error) {
      if ((await isRestored(pin, directory)) === false) throw error
    } finally {
      await rm(archive, { force: true })
      // Best effort: what stopped the extraction, such as a file lock, can stop this too, and is the error to report.
      await rm(partial, { recursive: true, force: true }).catch(() => {})
    }
    restored.set(pin.id, directory)
  }
  return restored
}

/**
 * The tar that extracts a .nupkg: Windows' own bsdtar (in Windows since 1803), which reads zip archives. A GNU tar
 * earlier on the PATH, such as Git for Windows', reads `C:\...` as a remote host and cannot read zips.
 */
export function tarExecutable(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string {
  if (platform !== 'win32') return 'tar'
  return win32.join(env.SystemRoot ?? env.windir ?? 'C:\\Windows', 'System32', 'tar.exe')
}

/** The WinMD files to project with C++/WinRT, from the restored packages. */
export async function windowsAppSdkWinmds(packages: ReadonlyMap<string, string>): Promise<string[]> {
  const directory = (id: string) => {
    const found = packages.get(id)
    if (found === undefined) throw new Error(`Internal error: ${id} was not restored.`)
    return found
  }
  const winmdsIn = async (path: string) => {
    if ((await directoryExists(path)) === false) throw new Error(`Expected WinMD files in ${path}.`)
    return (await readdir(path)).filter((name) => name.endsWith('.winmd')).sort().map((name) => join(path, name))
  }
  return [
    ...(await winmdsIn(join(directory('Microsoft.WindowsAppSDK.Foundation'), 'metadata'))),
    ...(await winmdsIn(join(directory('Microsoft.WindowsAppSDK.WinUI'), 'metadata'))),
    // 10.0.18362.0 is the newest metadata flavor the package ships, for SDKs from 19H1 on.
    ...(await winmdsIn(join(directory('Microsoft.WindowsAppSDK.InteractiveExperiences'), 'metadata', '10.0.18362.0'))),
    join(directory('Microsoft.Web.WebView2'), 'lib', 'Microsoft.Web.WebView2.Core.winmd'),
    ...(packages.has(WIDGETS_PACKAGE.id) ? await winmdsIn(join(directory(WIDGETS_PACKAGE.id), 'metadata')) : []),
  ]
}

export function cppwinrtExecutable(packages: ReadonlyMap<string, string>): string {
  const directory = packages.get('Microsoft.Windows.CppWinRT')
  if (directory === undefined) throw new Error('Internal error: Microsoft.Windows.CppWinRT was not restored.')
  return join(directory, 'bin', 'cppwinrt.exe')
}

/** The cppwinrt command that projects the Windows SDK and the Windows App SDK WinMDs into `outputDirectory`. */
export function cppwinrtCommand(options: { cppwinrt: string; sdkVersion: string; winmds: readonly string[]; outputDirectory: string }): string[] {
  return [
    options.cppwinrt,
    '-input',
    options.sdkVersion,
    ...options.winmds.flatMap((winmd) => ['-input', winmd]),
    '-output',
    options.outputDirectory,
  ]
}

/**
 * Generates the C++/WinRT projection headers (`winrt/...`) for the Windows SDK and the Windows App SDK with the pinned
 * cppwinrt, so every header comes from one cppwinrt version. Skipped while the inputs are unchanged.
 */
export async function generateProjection(options: {
  cppwinrt: string
  sdkVersion: string
  winmds: readonly string[]
  outputDirectory: string
  cwd: string
  verbose?: boolean
}): Promise<'generated' | 'unchanged'> {
  const stampPath = join(options.outputDirectory, '.inputs')
  const stamp = JSON.stringify({ cppwinrt: options.cppwinrt, sdk: options.sdkVersion, winmds: options.winmds })
  const previous = await readFile(stampPath, 'utf8').catch(() => undefined)
  if (previous === stamp && (await fileExists(join(options.outputDirectory, 'winrt', 'base.h')))) return 'unchanged'
  await rm(options.outputDirectory, { recursive: true, force: true })
  await mkdir(options.outputDirectory, { recursive: true })
  await runQuiet(cppwinrtCommand(options), { cwd: options.cwd, verbose: options.verbose })
  await writeFile(stampPath, stamp)
  return 'generated'
}
