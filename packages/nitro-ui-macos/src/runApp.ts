import { join } from 'node:path'
import { buildMacOS, type BuildArch } from './build'
import { readMacOSConfig } from './config'
import { fileExists } from './files'

export interface RunAppOptions {
  root: string
  release: boolean
  arch?: BuildArch
  skipBuild?: boolean
  serverURL?: string
  noDevServer?: boolean
  appArgs?: string[]
}

export async function runMacOS(options: RunAppOptions): Promise<void> {
  const { root, release, arch, skipBuild, serverURL, noDevServer } = options

  let executablePath: string
  if (skipBuild) {
    const config = await readMacOSConfig(root)
    const configuration = release ? 'release' : 'debug'
    executablePath = join(root, 'macos/build', configuration, `${config.name}.app`, 'Contents/MacOS', config.product)
    if ((await fileExists(executablePath)) === false) {
      throw new Error(`No built macOS app found at ${executablePath}. Run \`nitro-ui-macos build${release ? ' --release' : ''}\` first.`)
    }
  } else {
    const built = await buildMacOS({ root: root, release: release, arch: arch })
    executablePath = built.executablePath
  }

  const args: string[] = [executablePath]
  if (release === false && noDevServer !== true) {
    const url = serverURL ?? process.env.NITRO_DEV_SERVER_URL
    if (url !== undefined && url !== '') {
      args.push('-NitroUIDevServerURL', url)
    }
  }
  if (options.appArgs !== undefined && options.appArgs.length > 0) {
    args.push(...options.appArgs)
  }

  const child = Bun.spawn(args, {
    cwd: root,
    env: process.env,
    stdin: 'inherit',
    stdout: 'inherit',
    stderr: 'inherit',
  })
  const exitCode = await child.exited
  if (exitCode !== 0) {
    process.exitCode = exitCode
  }
}
