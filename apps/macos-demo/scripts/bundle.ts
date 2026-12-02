import { mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { bundle } from 'nitro-ui-bundler'
import { bundleStaticFramework } from 'nitro-ui-bundler/release'

export type BuildConfiguration = 'debug' | 'release'

export interface MacOSBundleOutput {
  bundleFile: string
  bundleResourceName: string
  assetCatalogPath: string
  frameworkSource: string | undefined
}

const appRoot = resolve(import.meta.dir, '..')
const entry = resolve(appRoot, 'src/index.tsx')
const buildDir = resolve(appRoot, 'build')

export async function bundleMacOSDemo(configuration: BuildConfiguration = 'debug'): Promise<MacOSBundleOutput> {
  const assetCatalogPath = resolve(buildDir, 'NitroUIImages.xcassets')
  await mkdir(buildDir, { recursive: true })

  if (configuration === 'release') {
    const bundleFile = resolve(buildDir, 'main.hbc')
    const frameworkSource = resolve(buildDir, 'NitroUIFramework.c')
    await mkdir(dirname(bundleFile), { recursive: true })
    await bundleStaticFramework(entry, bundleFile, frameworkSource, assetCatalogPath, 'macos')
    return {
      bundleFile: bundleFile,
      bundleResourceName: 'main.hbc',
      assetCatalogPath: assetCatalogPath,
      frameworkSource: frameworkSource,
    }
  }

  const bundleFile = resolve(buildDir, 'main.js')
  await mkdir(dirname(bundleFile), { recursive: true })
  await bundle(entry, bundleFile, {
    mode: 'development',
    platform: 'macos',
    assetCatalog: assetCatalogPath,
  })
  return {
    bundleFile: bundleFile,
    bundleResourceName: 'main.js',
    assetCatalogPath: assetCatalogPath,
    frameworkSource: undefined,
  }
}

if (import.meta.main) {
  const configuration: BuildConfiguration = process.argv.includes('--release') ? 'release' : 'debug'
  const output = await bundleMacOSDemo(configuration)
  console.log(`Bundled ${output.bundleFile} (${configuration})`)
}
