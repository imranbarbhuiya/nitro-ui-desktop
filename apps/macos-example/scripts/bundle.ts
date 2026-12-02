import { mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { bundle } from 'nitro-ui-bundler'

const appRoot = resolve(import.meta.dir, '..')
const entry = resolve(appRoot, 'src/index.tsx')
const outputFile = resolve(appRoot, 'build/main.js')

export async function bundleMacOS(): Promise<string> {
  await mkdir(dirname(outputFile), { recursive: true })
  await bundle(entry, outputFile, {
    mode: 'development',
    platform: 'macos',
  })
  return outputFile
}

if (import.meta.main) {
  const file = await bundleMacOS()
  console.log(`Bundled ${file}`)
}
