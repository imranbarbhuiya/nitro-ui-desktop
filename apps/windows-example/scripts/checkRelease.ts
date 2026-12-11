// Checks that windows/build/Release holds a release build: Hermes bytecode instead of the JS source, no debug database,
// and none of the strings only development builds carry (nitro-core's NITRO_DEBUG checks, React's development warnings).
// When windows/build/Debug exists, it must contain those strings, so the markers are known to still mean something.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const NAME = 'NitroUIExample'
const root = join(import.meta.dir, '..', 'windows', 'build')
const release = join(root, 'Release')
const debug = join(root, 'Debug')

/** Strings compiled only into development builds. */
const DEV_MARKERS = [
  // nitro-core, NITRO_DEBUG
  'has a non-ASCII name',
  'Did you link Nitro Modules twice',
  'Did you accidentally destructure',
  // React development build
  'Each child in a list should have a unique',
  'Invalid hook call',
]

const errors: string[] = []
const contains = (file: string, marker: string) => readFileSync(file).includes(Buffer.from(marker, 'latin1'))

const releaseFiles = readdirSync(release)
if (!releaseFiles.includes(`${NAME}.exe`)) errors.push(`${NAME}.exe is missing from ${release}`)
if (!releaseFiles.includes('main.hbc')) errors.push('main.hbc (Hermes bytecode) is missing')
for (const file of releaseFiles.filter((name) => name === 'main.js' || name.endsWith('.pdb'))) errors.push(`${file} must not ship in Release`)

const releaseBinaries = [`${NAME}.exe`, 'main.hbc'].map((file) => join(release, file)).filter((file) => existsSync(file))
for (const marker of DEV_MARKERS) {
  for (const file of releaseBinaries) {
    if (contains(file, marker)) errors.push(`${file} contains the development-only string "${marker}"`)
  }
}

if (existsSync(debug)) {
  const debugBinaries = [`${NAME}.exe`, 'main.js'].map((file) => join(debug, file)).filter((file) => existsSync(file))
  for (const marker of DEV_MARKERS) {
    if (!debugBinaries.some((file) => contains(file, marker))) errors.push(`No Debug binary contains "${marker}": update DEV_MARKERS`)
  }
}

if (errors.length > 0) {
  console.error(errors.join('\n'))
  process.exit(1)
}
console.log(`Release build has no development-only strings (${DEV_MARKERS.length} markers checked${existsSync(debug) ? ', all present in Debug' : ''}).`)
