import { runCapture } from './run'

export interface SwiftVersion {
  major: number
  minor: number
  patch: number
  raw: string
}

export const MINIMUM_SWIFT_MAJOR = 6
export const MINIMUM_SWIFT_MINOR = 4

export function parseSwiftVersion(output: string): SwiftVersion | undefined {
  const match = /Apple Swift version (\d+)\.(\d+)(?:\.(\d+))?|Swift version (\d+)\.(\d+)(?:\.(\d+))?/.exec(output)
  if (match === null) return undefined
  const majorRaw = match[1] ?? match[4]
  const minorRaw = match[2] ?? match[5]
  const patchRaw = match[3] ?? match[6] ?? '0'
  if (majorRaw === undefined || minorRaw === undefined) return undefined
  return {
    major: Number(majorRaw),
    minor: Number(minorRaw),
    patch: Number(patchRaw),
    raw: `${majorRaw}.${minorRaw}.${patchRaw}`,
  }
}

export function isSupportedSwiftVersion(version: SwiftVersion): boolean {
  if (version.major > MINIMUM_SWIFT_MAJOR) return true
  if (version.major < MINIMUM_SWIFT_MAJOR) return false
  return version.minor >= MINIMUM_SWIFT_MINOR
}

export interface MacOSToolchain {
  swiftVersion: SwiftVersion
  sdkVersion: string
}

export async function verifyMacOSToolchain(cwd: string): Promise<MacOSToolchain> {
  if (process.platform !== 'darwin') {
    throw new Error('nitro-ui-macos native builds require macOS with Xcode and Swift 6.4 or newer.')
  }

  let sdkResult: { stdout: string; stderr: string; exitCode: number }
  try {
    sdkResult = await runCapture(['xcrun', '--sdk', 'macosx', '--show-sdk-version'], { cwd: cwd })
  } catch {
    throw new Error(
      'Xcode Command Line Tools (`xcrun`) were not found. Install Xcode 27+ (with Swift 6.4+) and select it with `sudo xcode-select -s /Applications/Xcode.app`.',
    )
  }
  const sdkVersion = sdkResult.stdout.trim()
  if (sdkResult.exitCode !== 0 || sdkVersion === '') {
    throw new Error(
      `Could not locate the macOS SDK via \`xcrun --sdk macosx --show-sdk-version\`. ` +
      `Install Xcode 27+ (Swift 6.4+) and run \`sudo xcode-select -s /Applications/Xcode.app\`. ` +
      (sdkResult.stderr.trim() !== '' ? `Details: ${sdkResult.stderr.trim()}` : ''),
    )
  }

  let swiftResult: { stdout: string; stderr: string; exitCode: number }
  try {
    swiftResult = await runCapture(['swift', '--version'], { cwd: cwd })
  } catch {
    throw new Error('`swift` was not found in PATH. Install Xcode 27+ with Swift 6.4+.')
  }
  const combined = `${swiftResult.stdout}\n${swiftResult.stderr}`
  if (swiftResult.exitCode !== 0) {
    throw new Error(`\`swift --version\` failed (${swiftResult.exitCode}): ${combined.trim()}`)
  }
  const parsed = parseSwiftVersion(combined)
  if (parsed === undefined) {
    throw new Error(`Could not determine Swift version from output: ${combined.trim()}`)
  }
  if (isSupportedSwiftVersion(parsed) === false) {
    throw new Error(
      `Found Swift ${parsed.raw}, but NitroUI requires Swift ${MINIMUM_SWIFT_MAJOR}.${MINIMUM_SWIFT_MINOR}+ (Xcode 27+). ` +
      `Update Xcode or select a Swift 6.4+ toolchain with \`xcode-select\`.`,
    )
  }

  return { swiftVersion: parsed, sdkVersion: sdkVersion }
}
