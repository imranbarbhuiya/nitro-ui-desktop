// Checks that windows/build/Release (or with --arch arm64, windows/build/arm64/Release) holds a release build: Hermes bytecode instead of the JS source, no debug database,
// and none of the strings only development builds carry (nitro-core's NITRO_DEBUG checks, React's development warnings).
// The dev loop (nitro-ui-dev: the dev server loader, error sheet, dev menu) is compiled into Debug only, so its strings
// must not be in the Release exe either. When windows/build/Debug exists, its exe must contain all of those strings, so
// the markers are known to still mean something; a Debug folder without the exe is an error rather than a skipped check.
// The Release exe also loads no DLL at start-up that only development or crash reporting needs (DbgHelp): it is not
// in its imports, nor its delay-loaded imports.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const NAME = 'NitroUIExample'
// `--arch arm64` checks the ARM64 build (windows/build/arm64/<config>); x64's is in windows/build/<config>.
// The PC's own architecture (an x64 Bun under emulation on ARM64 still reports ARM64 here), as `build` defaults to.
const hostArch = (process.env.PROCESSOR_ARCHITEW6432 ?? process.env.PROCESSOR_ARCHITECTURE ?? '').toUpperCase() === 'ARM64' ? 'arm64' : 'x64'
const archIndex = process.argv.indexOf('--arch')
const arch = archIndex === -1 ? hostArch : process.argv[archIndex + 1]
if (arch !== 'x64' && arch !== 'arm64') throw new Error(`Unknown --arch "${arch}": expected x64 or arm64.`)
const root = arch === 'x64' ? join(import.meta.dir, '..', 'windows', 'build') : join(import.meta.dir, '..', 'windows', 'build', arch)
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

/** Strings of the native dev loop, compiled into the Debug exe only (as narrow or UTF-16 literals). */
const DEV_LOOP_MARKERS = [
  // The launch arguments the dev loader reads
  'NitroUIDevServerURL',
  'NitroUITestRun',
  // The dev server endpoints it calls
  'app.js?platform=ios',
  'open-in-editor',
  // nitro-ui-dev's hybrid objects and UI
  'DevBundles.openAfterRestart',
  ' Dev Server',
  'Change dev server',
  // The example's Debug-only test probes (windows/native/ExitProbe.cpp and DevLoopTest.cpp)
  'NITRO_EXIT_PROBE',
  'DEV_TEST_PLAN',
]

const errors: string[] = []
const contains = (file: string, marker: string) => {
  const bytes = readFileSync(file)
  return bytes.includes(Buffer.from(marker, 'latin1')) || bytes.includes(Buffer.from(marker, 'utf16le'))
}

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
const releaseExe = join(release, `${NAME}.exe`)
for (const marker of DEV_LOOP_MARKERS) {
  if (existsSync(releaseExe) && contains(releaseExe, marker)) errors.push(`${releaseExe} contains the dev loop's string "${marker}"`)
}
for (const file of releaseFiles.filter((name) => /^NitroUIDev|nitro-ui-dev/i.test(name))) errors.push(`${file} (the dev loop) must not ship in Release`)

/** DLLs the exe must not import: its loader would map them and run their DllMain in every app. */
const NOT_IMPORTED = ['dbghelp.dll']
/** A DLL the host always imports: if it is not found, the import table was not read right. */
const ALWAYS_IMPORTED = 'microsoft.windowsappruntime.bootstrap.dll'

/** The names of the DLLs a PE32+ image imports, delay-loaded ones included, lowercase. */
function importedDlls(image: Buffer): string[] {
  const pe = image.readUInt32LE(0x3c)
  if (image.toString('latin1', pe, pe + 4) !== 'PE\0\0') throw new Error('not a PE image')
  const sectionCount = image.readUInt16LE(pe + 6)
  const optional = pe + 24
  if (image.readUInt16LE(optional) !== 0x20b) throw new Error('not a PE32+ image')
  const sections = optional + image.readUInt16LE(pe + 20)
  const offsetOf = (rva: number) => {
    for (let index = 0; index < sectionCount; index++) {
      const section = sections + index * 40
      const address = image.readUInt32LE(section + 12)
      const size = Math.max(image.readUInt32LE(section + 8), image.readUInt32LE(section + 16))
      if (rva >= address && rva < address + size) return rva - address + image.readUInt32LE(section + 20)
    }
    throw new Error(`RVA 0x${rva.toString(16)} is in no section`)
  }
  const name = (rva: number) => {
    const start = offsetOf(rva)
    return image.toString('latin1', start, image.indexOf(0, start)).toLowerCase()
  }
  const directory = (index: number) => image.readUInt32LE(optional + 112 + index * 8)
  const names: string[] = []
  // The import descriptors (20 bytes, the name's RVA at 12), then the delay-load ones (32 bytes, at 4), each list
  // ending in an empty one.
  for (const [index, size, at] of [
    [1, 20, 12],
    [13, 32, 4],
  ] as const) {
    const rva = directory(index)
    if (rva === 0) continue
    for (let descriptor = offsetOf(rva); image.readUInt32LE(descriptor + at) !== 0; descriptor += size) names.push(name(image.readUInt32LE(descriptor + at)))
  }
  return names
}

let importCount = 0
if (existsSync(releaseExe)) {
  const imports = importedDlls(readFileSync(releaseExe))
  importCount = imports.length
  if (!imports.includes(ALWAYS_IMPORTED)) errors.push(`${releaseExe}'s imports (${imports.join(', ')}) do not include ${ALWAYS_IMPORTED}: is the import table read right?`)
  for (const dll of NOT_IMPORTED) {
    if (imports.includes(dll)) errors.push(`${releaseExe} imports ${dll}, which every app would then load at start-up`)
  }
}

const debugExe = join(debug, `${NAME}.exe`)
const checkDebug = existsSync(debug)
if (checkDebug && !existsSync(debugExe)) {
  errors.push(`${debug} has no ${NAME}.exe, so the markers cannot be checked against it: build Debug again or delete the folder`)
} else if (checkDebug) {
  const debugBinaries = [debugExe, join(debug, 'main.js')].filter((file) => existsSync(file))
  for (const marker of DEV_MARKERS) {
    if (!debugBinaries.some((file) => contains(file, marker))) errors.push(`No Debug binary contains "${marker}": update DEV_MARKERS`)
  }
  for (const marker of DEV_LOOP_MARKERS) {
    if (!contains(debugExe, marker)) errors.push(`The Debug exe does not contain "${marker}": update DEV_LOOP_MARKERS`)
  }
}

if (errors.length > 0) {
  console.error(errors.join('\n'))
  process.exit(1)
}
console.log(
  `Release build has no development-only strings (${DEV_MARKERS.length} markers checked, plus ${DEV_LOOP_MARKERS.length} of the dev loop${checkDebug ? ', all present in the Debug build' : '; no Debug build to check them against'}), and of its ${importCount} imported DLLs none is ${NOT_IMPORTED.join(' or ')}.`,
)
