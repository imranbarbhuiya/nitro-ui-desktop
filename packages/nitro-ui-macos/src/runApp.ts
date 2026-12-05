import { join } from 'node:path'
import { buildMacOS, type BuildArch } from './build'
import { readMacOSConfig } from './config'
import { fileExists } from './files'

interface RunAppOptions {
  root: string
  release: boolean
  arch?: BuildArch
  jobs?: number
  scratchPath?: string
  skipBuild?: boolean
  serverURL?: string
  noDevServer?: boolean
  appArgs?: string[]
}

export async function assertDevServerReachable(serverURL: string): Promise<void> {
  const probeURL = new URL('/client.js', serverURL.endsWith('/') ? serverURL : `${serverURL}/`)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 1500)
  try {
    const response = await fetch(probeURL, { method: 'HEAD', signal: controller.signal })
    if (response.ok || response.status === 405) return
    throw new Error(`HTTP ${response.status}`)
  } catch {
    throw new Error(
      `Dev server is not running at ${serverURL}. Start it first with \`nitro-ui-macos start\` (\`bun run macos:start\` in apps set up by \`init\`), pass \`--server <url>\`, or pass \`--no-dev-server\` to launch without connecting.`,
    )
  } finally {
    clearTimeout(timer)
  }
}

export function buildLaunchArgs(options: {
  executablePath: string
  release: boolean
  noDevServer?: boolean
  serverURL: string
  appArgs?: string[]
}): string[] {
  const args: string[] = [options.executablePath]
  if (options.release === false) {
    if (options.noDevServer === true) {
      args.push('-NitroUINoDevServer', 'YES')
    } else {
      args.push('-NitroUIDevServerURL', options.serverURL)
    }
  }
  if (options.appArgs !== undefined && options.appArgs.length > 0) {
    args.push(...options.appArgs)
  }
  return args
}

export async function runMacOS(options: RunAppOptions): Promise<void> {
  const { root, release, arch, jobs, scratchPath, skipBuild, serverURL, noDevServer } = options

  const effectiveServerURL = serverURL ?? process.env.NITRO_DEV_SERVER_URL ?? 'http://localhost:8081'
  if (release === false && noDevServer !== true) {
    await assertDevServerReachable(effectiveServerURL)
  }

  let executablePath: string
  if (skipBuild) {
    const config = await readMacOSConfig(root)
    const configuration = release ? 'release' : 'debug'
    executablePath = join(root, 'macos/build', configuration, `${config.name}.app`, 'Contents/MacOS', config.product)
    if ((await fileExists(executablePath)) === false) {
      throw new Error(`No built macOS app found at ${executablePath}. Run \`nitro-ui-macos build${release ? ' --release' : ''}\` first.`)
    }
  } else {
    const built = await buildMacOS({
      root: root,
      release: release,
      arch: arch,
      jobs: jobs,
      scratchPath: scratchPath,
    })
    executablePath = built.executablePath
  }

  const args = buildLaunchArgs({
    executablePath: executablePath,
    release: release,
    noDevServer: noDevServer,
    serverURL: effectiveServerURL,
    appArgs: options.appArgs,
  })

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
