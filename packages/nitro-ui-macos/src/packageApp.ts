import { cp, mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { buildMacOS, type BuildArch } from './build'
import { displayPath } from './files'
import { run, runQuiet } from './run'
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
  verbose?: boolean
}

interface PackageResult {
  appBundlePath: string
  dmgPath?: string
}

export async function packageMacOS(options: PackageOptions): Promise<PackageResult> {
  const { root, arch, jobs, scratchPath, signIdentity, notarizeProfile, output, noDmg, verbose } = options

  if (notarizeProfile !== undefined && signIdentity === undefined) {
    throw new Error('--notarize requires --sign <Developer ID Application identity>.')
  }

  const built = await buildMacOS({
    root: root,
    release: true,
    arch: arch,
    jobs: jobs,
    scratchPath: scratchPath,
    signIdentity: signIdentity,
    verbose: verbose,
  })

  let dmgPath: string | undefined
  if (noDmg !== true) {
    const safeName = built.config.name.replace(/[/\\:*?"<>|]/g, '-')
    dmgPath = output !== undefined
      ? resolve(root, output)
      : join(root, 'macos/build/release', `${safeName}-${built.config.version}.dmg`)
    await mkdir(dirname(dmgPath), { recursive: true })
    await rm(dmgPath, { force: true })

    const staging = await mkdtemp(join(tmpdir(), 'nitro-macos-dmg-'))
    try {
      const stagedApp = join(staging, basename(built.appBundlePath))
      await cp(built.appBundlePath, stagedApp, { recursive: true, verbatimSymlinks: true })
      await symlink('/Applications', join(staging, 'Applications'))

      await runQuiet(
        [
          'hdiutil',
          'create',
          '-volname',
          built.config.name,
          '-srcfolder',
          staging,
          '-ov',
          '-format',
          'UDZO',
          dmgPath,
        ],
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
      await run(
        ['xcrun', 'notarytool', 'submit', dmgPath, '--keychain-profile', notarizeProfile, '--wait'],
        { cwd: root, verbose: verbose },
      )
      await runQuiet(['xcrun', 'stapler', 'staple', dmgPath], { cwd: root, verbose: verbose, filter: staplerOutput })
      await runQuiet(['xcrun', 'stapler', 'staple', built.appBundlePath], { cwd: root, verbose: verbose, filter: staplerOutput })
    }

    console.log(`Packaged DMG: ${displayPath(dmgPath)}`)
  } else if (notarizeProfile !== undefined) {
    const zipTemp = await mkdtemp(join(tmpdir(), 'nitro-macos-notarize-'))
    try {
      const zipPath = join(zipTemp, `${built.config.product}.zip`)
      await runQuiet(['ditto', '-c', '-k', '--keepParent', built.appBundlePath, zipPath], { cwd: root, verbose: verbose })
      await run(
        ['xcrun', 'notarytool', 'submit', zipPath, '--keychain-profile', notarizeProfile, '--wait'],
        { cwd: root, verbose: verbose },
      )
      await runQuiet(['xcrun', 'stapler', 'staple', built.appBundlePath], { cwd: root, verbose: verbose, filter: staplerOutput })
    } finally {
      await rm(zipTemp, { recursive: true, force: true })
    }
  }

  return { appBundlePath: built.appBundlePath, dmgPath: dmgPath }
}
