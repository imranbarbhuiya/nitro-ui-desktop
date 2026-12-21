import { basename, join } from 'node:path'
import { fileExists } from '#tooling/files'
import { appManifestSchema, updateGitignore, updatePackageScripts, writeIfMissing, type InitResult } from '#tooling/init'
import { readPackageManifest } from '#tooling/packageDirectory'
import {
  DEFAULT_MINIMUM_WINDOWS,
  deriveAppId,
  deriveExecutableName,
  formatIssues,
  readOptionalAppConfig,
  WINDOWS_CONFIG_PATH,
  windowsConfigSchema,
} from './config'
import { WINDOWS_APP_SDK_VERSION } from './windowsAppSdk'

export interface InitOptions {
  root: string
  name?: string
  appId?: string
  publisher?: string
  quiet?: boolean
  /** Print what to run next (create prints its own). */
  nextSteps?: boolean
}

export const WINDOWS_SCRIPTS = {
  'windows': 'nitro-ui-windows run',
  'windows:start': 'nitro-ui-windows start',
  'windows:build': 'nitro-ui-windows build',
  'windows:package': 'nitro-ui-windows package',
}

export const WINDOWS_GITIGNORE_ENTRIES = ['.nitro/windows/', 'windows/build/', 'windows/dist/']

export const APP_MANIFEST_PATH = 'windows/app.manifest'

export function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

/**
 * The application manifest embedded in the executable: Windows 10/11 compatibility, per-monitor v2 DPI awareness (crisp
 * text on every display scale), long path support, and UTF-8 as the process code page.
 */
export function appManifest(appId: string, version: string): string {
  return `<?xml version="1.0" encoding="utf-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <assemblyIdentity type="win32" name="${escapeXml(appId)}" version="${escapeXml(version)}" processorArchitecture="amd64"/>
  <compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1">
    <application>
      <!-- Windows 10 and Windows 11 -->
      <supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/>
    </application>
  </compatibility>
  <application xmlns="urn:schemas-microsoft-com:asm.v3">
    <windowsSettings>
      <dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true/pm</dpiAware>
      <dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">PerMonitorV2</dpiAwareness>
      <longPathAware xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">true</longPathAware>
      <activeCodePage xmlns="http://schemas.microsoft.com/SMI/2019/WindowsSettings">UTF-8</activeCodePage>
    </windowsSettings>
  </application>
</assembly>
`
}

export async function initWindows(options: InitOptions): Promise<InitResult & { scriptsAdded: string[]; gitignoreUpdated: boolean }> {
  const { root } = options
  const appConfig = await readOptionalAppConfig(root)

  let fallbackName = basename(root)
  let nameSource = 'the directory name'
  const manifestPath = join(root, 'package.json')
  if (await fileExists(manifestPath)) {
    const parsed = appManifestSchema.safeParse(await readPackageManifest(manifestPath))
    if (parsed.success && parsed.data.name !== undefined && parsed.data.name !== '') {
      fallbackName = parsed.data.name
      nameSource = 'the package.json name'
    }
  }
  if (options.name !== undefined) nameSource = '--name'
  else if (appConfig.name !== undefined) nameSource = 'the app.json name'

  const displayName = options.name ?? appConfig.name ?? fallbackName
  const config = {
    name: deriveExecutableName(displayName),
    displayName: displayName,
    appId: options.appId ?? deriveAppId(displayName),
    publisher: options.publisher ?? 'CN=NitroUI Developer',
    version: '1.0.0.0',
    minimumWindows: DEFAULT_MINIMUM_WINDOWS,
    windowsAppSdk: { version: WINDOWS_APP_SDK_VERSION },
    nativeModules: { include: [], exclude: [] },
  }
  const validated = windowsConfigSchema.safeParse(config)
  if (validated.success === false) {
    throw new Error(
      `Cannot create a Windows app named "${displayName}" (from ${nameSource}):\n${formatIssues(validated.error)}\n` +
      'Pass --name <Name>, --app-id <id>, or --publisher "CN=<Publisher>" to choose them.',
    )
  }

  const result: InitResult = { created: [], skipped: [] }
  await writeIfMissing(root, WINDOWS_CONFIG_PATH, `${JSON.stringify(config, undefined, 2)}\n`, result)
  await writeIfMissing(root, APP_MANIFEST_PATH, appManifest(config.appId, config.version), result)
  const gitignoreUpdated = await updateGitignore(root, WINDOWS_GITIGNORE_ENTRIES)
  const scriptsAdded = await updatePackageScripts(root, WINDOWS_SCRIPTS)

  if (options.quiet !== true) {
    if (result.created.length > 0) console.log(`Created:\n${result.created.map((file) => `  - ${file}`).join('\n')}`)
    if (result.skipped.length > 0) console.log(`Skipped existing:\n${result.skipped.map((file) => `  - ${file}`).join('\n')}`)
    if (gitignoreUpdated) console.log('Updated .gitignore with the Windows build directories.')
    if (scriptsAdded.length > 0) console.log(`Added package.json scripts: ${scriptsAdded.join(', ')}`)
    if (options.nextSteps !== false) console.log('Next: `bunx nitro-ui-windows doctor`, then `bun run windows:start` and press d to build and launch the app.')
  }
  return { ...result, scriptsAdded: scriptsAdded, gitignoreUpdated: gitignoreUpdated }
}
