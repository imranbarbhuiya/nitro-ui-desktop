import { writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { z } from 'zod'
import { readPackageManifest } from '#tooling/packageDirectory'
import { run } from '#tooling/run'
import { SUPPORTED_NITRO_UI_VERSION } from '#tooling/versions'
import { initMacOS } from './init'
import { packageRoot } from './packageDirectory'
import { prepareMacOS } from './prepare'

const selfManifestSchema = z.object({
  version: z.string(),
})

const appPackageSchema = z.object({
  dependencies: z.record(z.string(), z.string()).optional(),
}).passthrough()

export interface CreateOptions {
  destination: string
  noInstall: boolean
  macosPackageSpec?: string
}

export async function createMacOSApp(options: CreateOptions): Promise<void> {
  const { destination, noInstall, macosPackageSpec } = options
  const directory = resolve(destination)
  const name = basename(directory)
  if (/^[A-Za-z][A-Za-z0-9]*$/.test(name) === false) {
    throw new Error(`Cannot create an app named "${name}". Use a name containing only letters and numbers, starting with a letter.`)
  }

  await run(
    ['bunx', `create-nitro-ui@${SUPPORTED_NITRO_UI_VERSION}`, directory, '--no-install'],
    { cwd: process.cwd() },
  )

  const selfManifestRaw = await readPackageManifest(join(packageRoot(), 'package.json'))
  const selfManifest = selfManifestSchema.parse(selfManifestRaw)
  const packageSpec = macosPackageSpec ?? selfManifest.version

  const appPkgPath = join(directory, 'package.json')
  const appPkgRaw = await readPackageManifest(appPkgPath)
  const appPkg = appPackageSchema.parse(appPkgRaw)
  const dependencies: Record<string, string> = {
    ...(appPkg.dependencies ?? {}),
    'nitro-ui-macos': packageSpec,
  }
  const updatedPkg = { ...appPkg, dependencies: dependencies }
  await writeFile(appPkgPath, `${JSON.stringify(updatedPkg, undefined, 2)}\n`)

  await initMacOS({ root: directory, name: name })

  if (noInstall === false) {
    await run(['bun', 'install'], { cwd: directory })
    await prepareMacOS(directory)
  }

  console.log(
    `\nCreated ${name} with macOS support.\n\n` +
    `  cd ${destination}\n` +
    `  bun run macos:start   # start the dev server\n` +
    `  bun run macos         # build and launch the macOS app\n`,
  )
}
