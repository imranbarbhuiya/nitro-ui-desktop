import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { plugin } from 'bun'
import { tryPackageDirectory } from '#tooling/packageDirectory'
import type { WindowsArch } from './arch'

/** Names the folder of the x64 hermesc and shermes the bundle worker compiles a Release bundle with. */
export const HERMES_COMPILERS_VARIABLE = 'NITRO_UI_WINDOWS_HERMES_COMPILERS'

/** The package of nitro-hermes' prebuilt Windows compilers: x64 programs, which ARM64 Windows runs emulated. */
export const HERMES_COMPILERS_PACKAGE = 'nitro-hermes-windows64'

/** The names nitro-hermes' `src/index.ts` exports, which `hermesModuleSource` gives in its place. */
export const HERMES_MODULE_EXPORTS = ['hermesSourceDirectory', 'hermesBuildDirectory', 'hermesBinDirectory', 'executableSuffix', 'shermesPath', 'hermescPath'] as const

const hermesIndexPattern = /(?:^|[\\/])nitro-hermes[\\/]src[\\/]index\.ts$/

/**
 * Why nitro-hermes-windows64 (hermesc and shermes, prebuilt for x64) is missing, and what to do, for a PC of `host`:
 * Bun leaves it out on ARM64, where it runs emulated, as its package is for x64 CPUs.
 */
export function missingHermesCompilersMessage(host: WindowsArch): string {
  if (host === 'arm64') {
    return (
      "Cannot find nitro-hermes-windows64, nitro-hermes' prebuilt hermesc and shermes. They are x64 programs (ARM64 Windows runs them " +
      'emulated), so Bun skips them on an ARM64 PC: run `bun install --cpu="*"` to install optional dependencies for every CPU.'
    )
  }
  return (
    "Cannot find nitro-hermes-windows64, nitro-hermes' prebuilt hermesc and shermes for Windows x64. " +
    'It installs as an optional dependency on Windows x64: run `bun install` on this machine.'
  )
}

/**
 * The source of a module standing in for nitro-hermes' `src/index.ts` (in `hermesPackage`), with the compilers in
 * `binDirectory`. nitro-hermes picks its compiler package by the exact host (`win32-x64` only on Windows) and throws on
 * any other at import, so on an ARM64 PC, where nitro-hermes-windows64 is installed and runs emulated, it cannot give
 * them. With no hermesc.exe or shermes.exe there, the module throws `missing` at import instead.
 */
export function hermesModuleSource(hermesPackage: string, binDirectory: string | undefined, missing: string): string {
  const found = binDirectory !== undefined && existsSync(join(binDirectory, 'hermesc.exe')) && existsSync(join(binDirectory, 'shermes.exe'))
  if (found === false) {
    return `throw new Error(${JSON.stringify(missing)})\n`
  }
  return [
    `import { resolve } from 'node:path'`,
    `export const hermesSourceDirectory = resolve(${JSON.stringify(hermesPackage)}, 'hermes')`,
    `export const hermesBuildDirectory = resolve(${JSON.stringify(hermesPackage)}, '.build/hermes-cmake')`,
    `export const hermesBinDirectory = ${JSON.stringify(binDirectory)}`,
    `export const executableSuffix = '.exe'`,
    `export const shermesPath = resolve(hermesBinDirectory, 'shermes.exe')`,
    `export const hermescPath = resolve(hermesBinDirectory, 'hermesc.exe')`,
    '',
  ].join('\n')
}

/**
 * The compilers' folder for nitro-hermes at `hermesPackage`: `HERMES_COMPILERS_VARIABLE` when set (the build passes the
 * staged package's, which CMake uses too), else nitro-hermes-windows64's `bin` as nitro-hermes resolves it.
 */
export function hermesBinDirectory(hermesPackage: string, environment: Record<string, string | undefined> = process.env): string | undefined {
  const named = environment[HERMES_COMPILERS_VARIABLE]
  if (named !== undefined && named !== '') return named
  const compilers = tryPackageDirectory(HERMES_COMPILERS_PACKAGE, [hermesPackage])
  return compilers === undefined ? undefined : join(compilers, 'bin')
}

/**
 * On Windows, registers a Bun plugin that loads `hermesModuleSource` in place of nitro-hermes' `src/index.ts`, so a
 * Release bundle (the bundler imports hermesc and shermes from it) compiles with nitro-hermes-windows64's compilers on
 * x64 and ARM64 alike. Call it from a module passed to `bun --preload`.
 */
export function installHermesCompilers(): void {
  if (process.platform !== 'win32') return
  plugin({
    name: 'nitro-ui-windows-hermes-compilers',
    setup(build) {
      build.onLoad({ filter: hermesIndexPattern }, (args) => {
        const hermesPackage = dirname(dirname(args.path))
        const missing = missingHermesCompilersMessage(process.arch === 'arm64' ? 'arm64' : 'x64')
        return { contents: hermesModuleSource(hermesPackage, hermesBinDirectory(hermesPackage), missing), loader: 'ts' }
      })
    },
  })
}
