import { createApp, type CreateAppOptions } from '#tooling/create'
import { version } from '../package.json'
import { windowsFileNameIssue } from './config'
import { initWindows } from './init'
import { prepareWindows } from './prepare'

export interface CreateOptions extends CreateAppOptions {
  /** Stages the installed app; tests replace it. */
  prepare?: (root: string, options: { skipToolchain: boolean; verbose: boolean }) => Promise<unknown>
  /** This machine's architecture; tests replace it. */
  arch?: string
}

export async function createWindowsApp(options: CreateOptions): Promise<void> {
  const prepare = options.prepare ?? prepareWindows
  await createApp(options, {
    platform: 'Windows',
    packageName: 'nitro-ui-windows',
    packageVersion: version,
    nameIssue: (name) => {
      const issue = windowsFileNameIssue(name)
      return issue === undefined ? undefined : `The name ${issue}.`
    },
    init: (app) => initWindows({ ...app, nextSteps: false }),
    // Checks the installed versions and runs the nitrogen pass. The toolchain steps wait for the first build, so a
    // machine without Visual Studio yet still gets a working app directory; `doctor` says what to install.
    prepare: (root) => prepare(root, { skipToolchain: true, verbose: options.verbose ?? false }),
    // Hermes' prebuilt compilers are x64 only; on an ARM64 PC a plain install leaves them out, and they run under
    // Windows' x64 emulation.
    installArguments: (options.arch ?? (process.platform === 'win32' ? process.arch : undefined)) === 'arm64' ? ['--cpu=*'] : [],
    nextSteps: [
      'bunx nitro-ui-windows doctor   # check the Windows build toolchain',
      'bun run windows:start          # start the dev server, then press d to build and launch the Windows app',
    ],
  })
}
