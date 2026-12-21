import { join } from 'node:path'
import { readRegistryValue } from './toolchain'

/** The architectures nitro-ui-windows builds: x64, and ARM64 (built on an ARM64 PC, or cross-compiled on x64). */
export const WINDOWS_ARCHES = ['x64', 'arm64'] as const
export type WindowsArch = (typeof WINDOWS_ARCHES)[number]

/** `--arch`: the host's own architecture when left out. */
export function parseArch(value: string | undefined, host: WindowsArch): WindowsArch {
  if (value === undefined) return host
  const arch = value.toLowerCase()
  if (arch === 'x64' || arch === 'arm64') return arch
  throw new Error(`Unsupported architecture "${value}". nitro-ui-windows builds x64 and arm64.`)
}

/**
 * The machine's architecture from Windows' own `PROCESSOR_ARCHITECTURE` (`AMD64`, `ARM64`, `x86`): from the registry,
 * which an x64 process emulated on ARM64 reads unchanged, else from the environment, else Node's `process.arch`.
 */
export function archFromProcessorArchitecture(value: string | undefined, fallback: string = process.arch): WindowsArch {
  const name = (value ?? '').trim().toUpperCase()
  if (name === 'ARM64') return 'arm64'
  if (name === 'AMD64') return 'x64'
  return fallback === 'arm64' ? 'arm64' : 'x64'
}

const ENVIRONMENT_KEY = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment'

let cachedHost: Promise<WindowsArch> | undefined

/** This PC's architecture (not this process's: Bun can run as x64 under emulation on an ARM64 PC). */
export function hostArch(): Promise<WindowsArch> {
  cachedHost ??= (async () => {
    if (process.platform !== 'win32') return archFromProcessorArchitecture(undefined)
    const registry = await readRegistryValue(ENVIRONMENT_KEY, 'PROCESSOR_ARCHITECTURE').catch(() => undefined)
    const value = typeof registry === 'string' ? registry : (process.env.PROCESSOR_ARCHITEW6432 ?? process.env.PROCESSOR_ARCHITECTURE)
    return archFromProcessorArchitecture(value)
  })()
  return cachedHost
}

/** Whether an app built for `arch` runs on a PC of `host`: ARM64 Windows runs x64 apps under emulation, not the reverse. */
export function runsOn(arch: WindowsArch, host: WindowsArch): boolean {
  return arch === host || (arch === 'x64' && host === 'arm64')
}

/** clang's target triple. */
export function clangTarget(arch: WindowsArch): string {
  return arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc'
}

/** VsDevCmd's `-arch` / `-host_arch` value. */
export function vsDevCmdArch(arch: WindowsArch): string {
  return arch === 'arm64' ? 'arm64' : 'amd64'
}

/** The folder name the Windows SDK (`Lib\<v>\um\<arch>`), the MSVC libraries and Visual Studio's redist use. */
export function libraryFolder(arch: WindowsArch): string {
  return arch
}

/** The NuGet runtime identifier: `win-x64`, `win-arm64`. */
export function runtimeIdentifier(arch: WindowsArch): string {
  return `win-${arch}`
}

/** A side-by-side manifest's `processorArchitecture`. */
export function manifestArch(arch: WindowsArch): string {
  return arch === 'arm64' ? 'arm64' : 'amd64'
}

/** IMAGE_FILE_MACHINE_* in a PE file's COFF header. */
export const PE_MACHINES: Readonly<Record<number, string>> = {
  0x014c: 'x86',
  0x8664: 'x64',
  0xaa64: 'arm64',
  0xa641: 'arm64ec',
  0x01c4: 'arm',
}

/** The machine field of a PE file (an .exe or .dll), or undefined when `bytes` is not one. */
export function peMachine(bytes: Uint8Array): number | undefined {
  if (bytes.length < 0x40 || bytes[0] !== 0x4d || bytes[1] !== 0x5a) return undefined
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const offset = view.getUint32(0x3c, true)
  if (offset + 6 > bytes.length) return undefined
  if (view.getUint32(offset, true) !== 0x00004550) return undefined
  return view.getUint16(offset + 4, true)
}

/** IMAGE_DYNAMIC_RELOCATION_ARM64X: the dynamic value relocations that turn an ARM64X file into its other view. */
const ARM64X_RELOCATION = 6

/**
 * Whether a PE file is ARM64X: one file with an ARM64 and an x64-compatible (ARM64EC) view, which an ARM64 process
 * loads as ARM64 whatever its header's machine says. Visual Studio's ARM64 C++ runtime is built this way, and its
 * `vcruntime140_1.dll` (needed by x64 code only) has an x64 header. An ARM64X file has ARM64X entries in its dynamic
 * value relocation table, which its load config points to (IMAGE_LOAD_CONFIG_DIRECTORY64's
 * DynamicValueRelocTableOffset and DynamicValueRelocTableSection).
 */
export function isArm64X(bytes: Uint8Array): boolean {
  const machine = peMachine(bytes)
  if (machine !== 0xaa64 && machine !== 0x8664) return false
  try {
    return hasArm64XRelocations(bytes)
  } catch (error) {
    // A truncated or malformed file: DataView throws RangeError past its end.
    if (error instanceof RangeError) return false
    throw error
  }
}

function hasArm64XRelocations(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const pe = view.getUint32(0x3c, true)
  const sectionCount = view.getUint16(pe + 6, true)
  const optionalSize = view.getUint16(pe + 20, true)
  const optional = pe + 24
  const sections = optional + optionalSize
  // PE32+ only (both ARM64 and x64 are), with at least 11 data directories (the load config is the 11th).
  if (sections + sectionCount * 40 > bytes.length || view.getUint16(optional, true) !== 0x20b) return false
  if (view.getUint32(optional + 108, true) < 11) return false
  const section = (index: number) => ({ virtualSize: view.getUint32(sections + index * 40 + 8, true), address: view.getUint32(sections + index * 40 + 12, true), rawSize: view.getUint32(sections + index * 40 + 16, true), rawOffset: view.getUint32(sections + index * 40 + 20, true) })
  const fileOffset = (rva: number): number | undefined => {
    for (let index = 0; index < sectionCount; index++) {
      const { virtualSize, address, rawSize, rawOffset } = section(index)
      if (rva >= address && rva < address + Math.max(virtualSize, rawSize)) return rva - address + rawOffset
    }
    return undefined
  }
  const loadConfigRva = view.getUint32(optional + 112 + 10 * 8, true)
  const config = loadConfigRva === 0 ? undefined : fileOffset(loadConfigRva)
  if (config === undefined || config + 232 > bytes.length) return false
  if (view.getUint32(config, true) < 232) return false
  const tableOffset = view.getUint32(config + 224, true)
  const tableSection = view.getUint16(config + 228, true)
  if (tableSection === 0 || tableSection > sectionCount) return false
  const table = section(tableSection - 1).rawOffset + tableOffset
  if (table + 8 > bytes.length || view.getUint32(table, true) !== 1) return false
  const end = Math.min(bytes.length, table + 8 + view.getUint32(table + 4, true))
  // IMAGE_DYNAMIC_RELOCATION64 entries: an 8-byte symbol, then the size of the relocations that follow.
  for (let entry = table + 8; entry + 12 <= end; ) {
    if (view.getBigUint64(entry, true) === BigInt(ARM64X_RELOCATION)) return true
    entry += 12 + view.getUint32(entry + 8, true)
  }
  return false
}

/**
 * Whether a PE file loads into a process of `arch`: its machine is `arch`'s, or, for ARM64, it is ARM64X (which an
 * x64 process cannot load, so it never counts as x64).
 */
export function peLoadsAs(bytes: Uint8Array, arch: WindowsArch): boolean {
  const arm64x = isArm64X(bytes)
  return arch === 'arm64' ? peMachine(bytes) === 0xaa64 || arm64x : peMachine(bytes) === 0x8664 && arm64x === false
}

/**
 * Where `build` puts an architecture's executable: x64 in `windows/build/<Debug|Release>` as before ARM64 builds
 * existed, others in `windows/build/<arch>/<Debug|Release>`.
 */
export function outputDirectoryFor(root: string, configuration: string, arch: WindowsArch): string {
  return arch === 'x64' ? join(root, 'windows', 'build', configuration) : join(root, 'windows', 'build', arch, configuration)
}

/** An architecture's suffix for files and folders in the stage: none for x64, `-arm64` for ARM64. */
export function stageSuffix(arch: WindowsArch): string {
  return arch === 'x64' ? '' : `-${arch}`
}
