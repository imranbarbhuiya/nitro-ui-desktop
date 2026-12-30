import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { basename, join, resolve, win32 } from 'node:path'
import { z } from 'zod'
import { readPackageManifest } from './packageDirectory'
import { run, runQuiet } from './run'
import { showNothing } from './toolOutput'
import { SUPPORTED_NITRO_UI_VERSION } from './versions'

const appPackageSchema = z.object({
  dependencies: z.record(z.string(), z.string()).optional(),
})

export interface CreateCommandOptions {
  cwd: string
  verbose: boolean
  /** Show the command's output only if it fails, or with `verbose`. */
  quiet?: boolean
}

export type CreateCommandRunner = (command: string[], options: CreateCommandOptions) => Promise<void>

export interface CreateAppOptions {
  /** The directory to create, whose last segment names the app. */
  destination: string
  /** Stop after `init`, before `bun install` and `prepare`. */
  noInstall: boolean
  verbose?: boolean
  /** The dependency spec for the CLI's package, instead of its running version. */
  packageSpec?: string
  /** Runs `bun x create-nitro-ui` and `bun install`; tests replace it. */
  run?: CreateCommandRunner
}

/** What a desktop CLI adds to a new app. */
export interface CreateTarget {
  /** The platform's name in messages, such as `macOS`. */
  platform: string
  packageName: string
  packageVersion: string
  /** Why `name` can't name an app on this platform, as a sentence, besides the rule every name follows. */
  nameIssue?: (name: string) => string | undefined
  init: (app: { root: string; name: string }) => Promise<unknown>
  prepare: (root: string) => Promise<unknown>
  /** Extra `bun install` arguments for this machine, such as `--cpu=*`. */
  installArguments?: string[]
  /** The commands to run in the new app once it is installed, one per line. */
  nextSteps: string[]
}

/**
 * The dependency spec to write for a `--package` value. A relative path to a tarball or folder, with or without
 * `file:`, is made absolute: written as given, `bun install` would read it from inside the new app. A folder without
 * `./` or `file:` stays as given, because Bun reads `owner/name` as a GitHub repository.
 */
export function packageSpecFor(spec: string, cwd: string): string {
  const path = localPackagePath(spec, cwd)
  const given = spec.startsWith('file:') ? spec.slice('file:'.length) : spec
  return path === undefined || win32.isAbsolute(given) ? spec : path
}

/** The absolute path a `--package` value names, or `undefined` when it is not a local tarball or folder. */
export function localPackagePath(spec: string, cwd: string): string | undefined {
  const hasFileProtocol = spec.startsWith('file:')
  const path = hasFileProtocol ? spec.slice('file:'.length) : spec
  // The Windows rules also take every POSIX absolute path as one.
  const isAbsolute = win32.isAbsolute(path)
  const isPath =
    hasFileProtocol || isAbsolute || /^\.\.?(?:[\\/]|$)/.test(path) || (/\.(tgz|tar\.gz)$/i.test(path) && path.includes(':') === false)
  if (isPath === false) return undefined
  return isAbsolute ? path : resolve(cwd, path)
}

/** `path` as an argument to type in a shell, in quotes when it needs them. */
export function shellPath(path: string, platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') return /^[\w.:/\\-]+$/.test(path) ? path : `"${path}"`
  return /^[\w.:/-]+$/.test(path) ? path : `"${path.replace(/["$`\\]/g, '\\$&')}"`
}

export const runCreateCommand: CreateCommandRunner = async (command, { cwd, verbose, quiet }) => {
  if (quiet === true && verbose === false) await runQuiet(command, { cwd: cwd, filter: showNothing })
  else await run(command, { cwd: cwd, verbose: verbose })
}

/** Runs `step`, adding `wayForward` to the message when it fails: a rerun of create stops on the folder it left. */
async function withWayForward(step: () => Promise<unknown>, wayForward: string): Promise<void> {
  try {
    await step()
  } catch (error) {
    throw new Error(`${error instanceof Error ? error.message : String(error)}\n\n${wayForward}`, { cause: error })
  }
}

/** Creates a NitroUI app with `target` added: create-nitro-ui, the dependency, init, then `bun install` and prepare. */
export async function createApp(options: CreateAppOptions, target: CreateTarget): Promise<void> {
  const { destination, noInstall, packageSpec } = options
  const verbose = options.verbose ?? false
  const runCommand = options.run ?? runCreateCommand
  const cwd = process.cwd()
  const directory = resolve(destination)
  const name = basename(directory)
  const nameIssue = /^[A-Za-z][A-Za-z0-9]*$/.test(name)
    ? target.nameIssue?.(name)
    : 'Use a name containing only letters and numbers, starting with a letter.'
  if (nameIssue !== undefined) throw new Error(`Cannot create an app named "${name}". ${nameIssue}`)
  // Checked before anything is written: once the app's package.json names a missing path, `bun install` can't recover.
  const packagePath = packageSpec === undefined ? undefined : localPackagePath(packageSpec, cwd)
  if (packagePath !== undefined && existsSync(packagePath) === false) {
    throw new Error(`Cannot find --package ${packageSpec}: nothing at ${packagePath}.`)
  }

  // `bun x`, the same as `bunx`, so only `bun` has to be on PATH. Quiet, because create-nitro-ui ends with next steps
  // of its own, for iOS and Android and before anything is installed.
  const scaffolder = `create-nitro-ui@${SUPPORTED_NITRO_UI_VERSION}`
  console.log(`Creating ${name} with ${scaffolder}...`)
  await runCommand(['bun', 'x', scaffolder, directory, '--no-install'], { cwd: cwd, verbose: verbose, quiet: true })

  const manifestPath = join(directory, 'package.json')
  // Written back as read: a manifest parsed with the schema would move `dependencies` to the top.
  const manifest = z.record(z.string(), z.unknown()).parse(await readPackageManifest(manifestPath))
  const dependencies = {
    ...appPackageSchema.parse(manifest).dependencies,
    [target.packageName]: packageSpec === undefined ? target.packageVersion : packageSpecFor(packageSpec, cwd),
  }
  await writeFile(manifestPath, `${JSON.stringify({ ...manifest, dependencies: dependencies }, undefined, 2)}\n`)

  await target.init({ root: directory, name: name })

  const installArguments = target.installArguments ?? []
  // As typed in a shell: `--cpu=*` quoted so the shell doesn't expand the `*`.
  const installCommand = ['bun', 'install', ...installArguments.map((argument) => argument.replace(/=(.*\*.*)$/, '="$1"'))].join(' ')
  if (noInstall === false) {
    await withWayForward(
      () => runCommand(['bun', 'install', ...installArguments], { cwd: directory, verbose: verbose }),
      `The app is in ${directory}; run \`${installCommand}\` there once the problem is fixed.`,
    )
    await withWayForward(
      () => target.prepare(directory),
      `The app is in ${directory}; run \`bunx ${target.packageName} prepare\` there once the problem is fixed.`,
    )
  }

  const steps = [`cd ${shellPath(destination)}`, ...(noInstall ? [installCommand] : []), ...target.nextSteps]
  console.log(`\nCreated ${name} with ${target.platform} support.\n\n${steps.map((step) => `  ${step}\n`).join('')}`)
}
