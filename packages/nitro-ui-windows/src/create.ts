import { writeFile } from 'node:fs/promises'
import { basename, isAbsolute, join, resolve } from 'node:path'
import { z } from 'zod'
import { readPackageManifest } from '#tooling/packageDirectory'
import { run } from '#tooling/run'
import { SUPPORTED_NITRO_UI_VERSION } from '#tooling/versions'
import { windowsFileNameIssue } from './config'
import { initWindows } from './init'
import { packageRoot } from './packageDirectory'
import { prepareWindows } from './prepare'

const selfManifestSchema = z.object({
  version: z.string(),
})

const appPackageSchema = z.object({
  dependencies: z.record(z.string(), z.string()).optional(),
}).passthrough()

export interface CreateOptions {
  destination: string
  noInstall: boolean
  windowsPackageSpec?: string
  /** Runs `bun x create-nitro-ui` and `bun install`, with their output in the terminal; tests replace it. */
  run?: (command: string[], options: { cwd: string }) => Promise<void>
}

/** Why `name` can't name a new app, or undefined when it can. */
export function appNameIssue(name: string): string | undefined {
  if (/^[A-Za-z][A-Za-z0-9]*$/.test(name) === false) return 'Use a name containing only letters and numbers, starting with a letter.'
  const issue = windowsFileNameIssue(name)
  if (issue !== undefined) return `The name ${issue}.`
  return undefined
}

/**
 * The dependency spec to write for nitro-ui-windows. A relative path to a tarball or folder is made absolute: written
 * as given, `bun install` would read it from inside the new app.
 */
export function packageSpecFor(spec: string, cwd: string): string {
  const relativePath = /^\.\.?[\\/]/.test(spec) || (/\.(tgz|tar\.gz)$/i.test(spec) && spec.includes(':') === false)
  return relativePath && isAbsolute(spec) === false ? resolve(cwd, spec) : spec
}

export async function createWindowsApp(options: CreateOptions): Promise<void> {
  const { destination, noInstall, windowsPackageSpec } = options
  const runCommand = options.run ?? run
  const directory = resolve(destination)
  const name = basename(directory)
  const issue = appNameIssue(name)
  if (issue !== undefined) throw new Error(`Cannot create an app named "${name}". ${issue}`)

  // `bun x`, the same as `bunx`, so only `bun` has to be on PATH.
  await runCommand(
    ['bun', 'x', `create-nitro-ui@${SUPPORTED_NITRO_UI_VERSION}`, directory, '--no-install'],
    { cwd: process.cwd() },
  )

  const selfManifest = selfManifestSchema.parse(await readPackageManifest(join(packageRoot(), 'package.json')))
  const packageSpec = windowsPackageSpec === undefined ? selfManifest.version : packageSpecFor(windowsPackageSpec, process.cwd())

  const appPkgPath = join(directory, 'package.json')
  const appPkg = appPackageSchema.parse(await readPackageManifest(appPkgPath))
  const dependencies: Record<string, string> = {
    ...(appPkg.dependencies ?? {}),
    'nitro-ui-windows': packageSpec,
  }
  await writeFile(appPkgPath, `${JSON.stringify({ ...appPkg, dependencies: dependencies }, undefined, 2)}\n`)

  await initWindows({ root: directory, name: name, nextSteps: false })

  if (noInstall === false) {
    await runCommand(['bun', 'install'], { cwd: directory })
    // Checks the installed versions and runs the nitrogen pass. The toolchain steps wait for the first build, so a
    // machine without Visual Studio yet still gets a working app directory; `doctor` says what to install.
    await prepareWindows(directory, { skipToolchain: true })
  }

  console.log(
    `\nCreated ${name} with Windows support.\n\n` +
    `  cd ${destination}\n` +
    (noInstall ? '  bun install\n' : '') +
    '  bunx nitro-ui-windows doctor   # check the Windows build toolchain\n' +
    '  bun run windows:start          # start the dev server, then press d to build and launch the Windows app\n',
  )
}
