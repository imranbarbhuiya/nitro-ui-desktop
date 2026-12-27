import { cp, mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { displayPath } from '#tooling/files'
import { run, runQuiet } from '#tooling/run'
import { buildMacOS, type BuildArch } from './build'
import { codesignOutput, hdiutilOutput, staplerOutput } from './toolOutput'

interface PackageOptions {
  root: string
  arch?: BuildArch
  jobs?: number
  scratchPath?: string
  signIdentity?: string
  notarizeProfile?: string
  output?: string
  noDmg?: boolean
  /** Replaces the app's `.env` files. */
  envFile?: string
  verbose?: boolean
}

interface PackageResult {
  appBundlePath: string
  dmgPath?: string
}

interface DistributeOptions {
  root: string
  appBundlePath: string
  name: string
  product: string
  version: string
  signIdentity?: string
  notarizeProfile?: string
  output?: string
  noDmg?: boolean
  verbose?: boolean
}

async function notarize(path: string, profile: string, root: string, verbose: boolean | undefined): Promise<void> {
  await run(['xcrun', 'notarytool', 'submit', path, '--keychain-profile', profile, '--wait'], { cwd: root, verbose: verbose })
}

async function staple(path: string, root: string, verbose: boolean | undefined): Promise<void> {
  await runQuiet(['xcrun', 'stapler', 'staple', path], { cwd: root, verbose: verbose, filter: staplerOutput })
}

/**
 * Notarizes and staples a built, signed `.app`, then packages it into a `.dmg` that is signed, notarized, and stapled
 * in turn, so the app keeps its ticket after it is copied out of the disk image.
 */
export async function distributeApp(options: DistributeOptions): Promise<string | undefined> {
  const { root, appBundlePath, signIdentity, notarizeProfile, output, noDmg, verbose } = options

  if (notarizeProfile !== undefined) {
    const zipTemp = await mkdtemp(join(tmpdir(), 'nitro-macos-notarize-'))
    try {
      const zipPath = join(zipTemp, `${options.product}.zip`)
      await runQuiet(['ditto', '-c', '-k', '--keepParent', appBundlePath, zipPath], { cwd: root, verbose: verbose })
      await notarize(zipPath, notarizeProfile, root, verbose)
    } finally {
      await rm(zipTemp, { recursive: true, force: true })
    }
    await staple(appBundlePath, root, verbose)
  }

  if (noDmg === true) return undefined

  const safeName = options.name.replace(/[/\\:*?"<>|]/g, '-')
  const dmgPath = output !== undefined
    ? resolve(root, output)
    : join(root, 'macos/build/release', `${safeName}-${options.version}.dmg`)
  await mkdir(dirname(dmgPath), { recursive: true })
  await rm(dmgPath, { force: true })

  const staging = await mkdtemp(join(tmpdir(), 'nitro-macos-dmg-'))
  try {
    await cp(appBundlePath, join(staging, basename(appBundlePath)), { recursive: true, verbatimSymlinks: true })
    await symlink('/Applications', join(staging, 'Applications'))
    await runQuiet(
      ['hdiutil', 'create', '-volname', options.name, '-srcfolder', staging, '-ov', '-format', 'UDZO', dmgPath],
      { cwd: root, verbose: verbose, filter: hdiutilOutput },
    )
  } finally {
    await rm(staging, { recursive: true, force: true })
  }

  if (signIdentity !== undefined) {
    await runQuiet(['codesign', '--force', '--timestamp', '--sign', signIdentity, dmgPath], {
      cwd: root,
      verbose: verbose,
      filter: codesignOutput,
    })
  }
  if (notarizeProfile !== undefined) {
    await notarize(dmgPath, notarizeProfile, root, verbose)
    await staple(dmgPath, root, verbose)
  }
  return dmgPath
}

export async function packageMacOS(options: PackageOptions): Promise<PackageResult> {
  const { root, arch, jobs, scratchPath, signIdentity, notarizeProfile, output, noDmg, verbose } = options

  if (notarizeProfile !== undefined && signIdentity === undefined) {
    throw new Error('--notarize requires --sign <Developer ID Application identity>.')
  }
  if (output !== undefined && noDmg === true) {
    throw new Error('--output names the .dmg, so it can\'t be used with --no-dmg.')
  }

  const built = await buildMacOS({
    root: root,
    release: true,
    arch: arch,
    jobs: jobs,
    scratchPath: scratchPath,
    signIdentity: signIdentity,
    envFile: options.envFile,
    verbose: verbose,
  })

  const dmgPath = await distributeApp({
    root: root,
    appBundlePath: built.appBundlePath,
    name: built.config.name,
    product: built.config.product,
    version: built.config.version,
    signIdentity: signIdentity,
    notarizeProfile: notarizeProfile,
    output: output,
    noDmg: noDmg,
    verbose: verbose,
  })
  if (dmgPath !== undefined) console.log(`Packaged DMG: ${displayPath(dmgPath)}`)
  return { appBundlePath: built.appBundlePath, dmgPath: dmgPath }
}
