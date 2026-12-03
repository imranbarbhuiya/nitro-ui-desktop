import { chmod, copyFile, mkdir, readdir, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { spawn } from 'bun'
import { bundleMacOSDemo, type BuildConfiguration } from './bundle'

const appRoot = resolve(import.meta.dir, '..')
const repoRoot = resolve(appRoot, '../..')
const macosDir = resolve(appRoot, 'macos')
const buildDir = resolve(appRoot, 'build')
const appBundlePath = resolve(buildDir, 'NitroUI Desktop Lab.app')

async function runOrThrow(command: string[], cwd: string, env: Record<string, string | undefined>): Promise<void> {
  const proc = spawn(command, {
    cwd: cwd,
    env: env,
    stdout: 'inherit',
    stderr: 'inherit',
  })
  const exitCode = await proc.exited
  if (exitCode !== 0) {
    throw new Error(`Command failed (${exitCode}): ${command.join(' ')}`)
  }
}

async function generateAppIcon(resourcesDir: string): Promise<void> {
  const iconsetDir = resolve(buildDir, 'AppIcon.iconset')
  const icnsPath = resolve(resourcesDir, 'AppIcon.icns')
  await rm(iconsetDir, { recursive: true, force: true })
  await runOrThrow(
    ['swift', resolve(appRoot, 'scripts/generate-icon.swift'), iconsetDir],
    appRoot,
    process.env,
  )
  await runOrThrow(['iconutil', '-c', 'icns', iconsetDir, '-o', icnsPath], appRoot, process.env)
}

async function compileAssetCatalogIfNonEmpty(assetCatalogPath: string, resourcesDir: string): Promise<void> {
  const entries = await readdir(assetCatalogPath)
  const hasAssets = entries.some((entry) => entry.endsWith('.imageset') || entry.endsWith('.dataset'))
  if (!hasAssets) {
    return
  }
  await runOrThrow(
    [
      'xcrun',
      'actool',
      '--compile',
      resourcesDir,
      '--platform',
      'macosx',
      '--minimum-deployment-target',
      '13.0',
      assetCatalogPath,
    ],
    appRoot,
    process.env,
  )
}

/** `swift build` stamps the deployment target as the SDK, which makes AppKit use its pre-Liquid Glass appearance. */
async function stampBuildSdk(binary: string): Promise<void> {
  const sdk = (await new Response(
    spawn(['xcrun', '--sdk', 'macosx', '--show-sdk-version'], { stdout: 'pipe' }).stdout,
  ).text()).trim()
  await runOrThrow(
    ['xcrun', 'vtool', '-set-build-version', 'macos', '13.0', sdk, '-replace', '-output', binary, binary],
    appRoot,
    process.env,
  )
}

async function compileStaticFramework(frameworkSource: string): Promise<string> {
  const objectFile = resolve(buildDir, 'NitroUIFramework.o')
  const hermesGeneratedInclude = resolve(repoRoot, 'packages/nitro-hermes/Generated/include')
  const hermesInclude = resolve(repoRoot, 'packages/nitro-hermes/hermes/include')
  const runtimeCxxInclude = resolve(repoRoot, 'packages/nitro-ui-runtime/Sources/NitroUIRuntimeCxx/include')
  await runOrThrow(
    [
      'xcrun',
      'clang',
      '-c',
      '-O3',
      '-w',
      '-arch',
      'arm64',
      '-mmacosx-version-min=13.0',
      '-fno-modules',
      '-DSTATIC_HERMES',
      '-DNDEBUG',
      '-fno-strict-aliasing',
      '-fno-strict-overflow',
      '-I',
      hermesGeneratedInclude,
      '-I',
      hermesInclude,
      '-I',
      runtimeCxxInclude,
      '-o',
      objectFile,
      frameworkSource,
    ],
    appRoot,
    process.env,
  )
  return objectFile
}

export async function buildMacOSDemoApp(configuration: BuildConfiguration = 'debug'): Promise<string> {
  const bundleOutput = await bundleMacOSDemo(configuration)
  const env: Record<string, string | undefined> = {
    ...process.env,
    NITRO_UI_PLATFORM: 'macos',
  }

  const swiftArgs = [
    'swift',
    'build',
    '-c',
    configuration,
    '--arch',
    'arm64',
    '-j',
    '4',
    '--package-path',
    macosDir,
    '--product',
    'NitroUIDesktopLab',
  ]

  if (bundleOutput.frameworkSource !== undefined) {
    const objectFile = await compileStaticFramework(bundleOutput.frameworkSource)
    swiftArgs.push('-Xlinker', objectFile)
  }

  await runOrThrow(swiftArgs, appRoot, env)

  const binarySource = resolve(macosDir, `.build/${configuration}/NitroUIDesktopLab`)
  const contentsDir = resolve(appBundlePath, 'Contents')
  const macOSBinDir = resolve(contentsDir, 'MacOS')
  const resourcesDir = resolve(contentsDir, 'Resources')

  await rm(appBundlePath, { recursive: true, force: true })
  await mkdir(macOSBinDir, { recursive: true })
  await mkdir(resourcesDir, { recursive: true })

  const binaryDestination = resolve(macOSBinDir, 'NitroUIDesktopLab')
  await copyFile(binarySource, binaryDestination)
  await stampBuildSdk(binaryDestination)
  await chmod(binaryDestination, 0o755)
  await copyFile(resolve(macosDir, 'Info.plist'), resolve(contentsDir, 'Info.plist'))
  await copyFile(bundleOutput.bundleFile, resolve(resourcesDir, bundleOutput.bundleResourceName))
  await generateAppIcon(resourcesDir)
  await compileAssetCatalogIfNonEmpty(bundleOutput.assetCatalogPath, resourcesDir)

  await runOrThrow(['codesign', '--force', '--deep', '--sign', '-', appBundlePath], appRoot, process.env)
  return appBundlePath
}

if (import.meta.main) {
  const configuration: BuildConfiguration = process.argv.includes('--release') ? 'release' : 'debug'
  const appPath = await buildMacOSDemoApp(configuration)
  console.log(`Built ${appPath} (${configuration})`)
}
