#!/usr/bin/env bun
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { isMissingFile } from '#tooling/files'
import { SUPPORTED_NITRO_UI_VERSION } from '#tooling/versions'
import { parseArch, type WindowsArch } from './arch'
import { parseJobs } from './build'
import { unexpectedArguments } from './runApp'
import { WINDOWS_APP_SDK_VERSION } from './windowsAppSdk'

const usage = `Usage: nitro-ui-windows <command> [options]

Run NitroUI ${SUPPORTED_NITRO_UI_VERSION} apps on Windows with WinUI 3. PARITY.md lists how each NitroUI feature works.
Calls into a native module without Windows code throw "<Class>.<member> has no Windows implementation".
Build x64 and ARM64 apps on either architecture. An x64 PC can cross-compile ARM64 apps but cannot run them.
Windows on ARM64 also runs x64 apps. For development, install Windows App Runtime ${WINDOWS_APP_SDK_VERSION} or a later
${WINDOWS_APP_SDK_VERSION.split('.')[0]}.x release for the app's architecture. Packaged apps include their own runtime.

Commands:
  create <AppName> [--no-install] [--package <spec>]
      Create a new NitroUI ${SUPPORTED_NITRO_UI_VERSION} app initialized for Windows: create-nitro-ui, the nitro-ui-windows
      dependency, init, then bun install and prepare (not with --no-install).
      The last segment of <AppName> names the app: ASCII letters and numbers, starting with a letter.
      --package sets the dependency's spec: a version, a URL, or a path to a tarball or folder. Start a relative path
      with ./ or ../: Bun reads dist/folder as a GitHub repository.
  doctor
      Check this machine's Windows build toolchain. Exits 1 when a required check fails.
  init [--name <Name>] [--app-id <id>] [--publisher <CN=...>]
      Add windows/config.json, windows/app.manifest, the windows package.json scripts and .gitignore entries to an
      existing NitroUI app (never overwrites existing files or scripts).
  prepare [--clean]
      Verify NitroUI/nitro-core versions, run the Windows nitrogen pass, and stage .nitro/windows (CMake project,
      stubs, Windows App SDK, C++/WinRT projection).
  start [--port <port>] [--env-file <file>]
      Start the NitroUI dev server with the Windows platform transform, on 127.0.0.1 only, on --port, else the port of
      NITRO_DEV_SERVER_URL, else 8081. Debug apps' output prints here.
      In its terminal, d builds and launches the Windows app and shift+d launches the last build.
  build [--release [--symbols <directory>]] [--arch x64|arm64] [--jobs <n>] [--clean] [--env-file <file>]
      Bundle JS and build windows/build/<Debug|Release>/<Name>.exe (x64) or windows/build/arm64/<Debug|Release>/<Name>.exe.
      --arch defaults to this PC's architecture; arm64 needs Visual Studio's "MSVC C++ ARM64/ARM64EC build tools".
      --symbols writes a Release build's PDB (line tables, for crash dumps) to <directory>, not next to the exe.
  run [--release] [--attach] [--build-only | --skip-build] [--server <url>] [--no-dev-server] [-- <app args...>]
      Build and launch the app, replacing a running instance, and return (alias: windows).
      A Debug app loads its JS from the dev server (--server, else NITRO_DEV_SERVER_URL, else http://127.0.0.1:8081),
      which has to answer before the app launches; --no-dev-server runs the JS bundled into the build. Release apps
      always run their own bundle, so --server goes with Debug runs that launch the app only.
      --attach stays attached, streaming .nitro/windows/logs/<config>.log, and exits with the app's exit code.
      Also takes build's --arch, --jobs and --env-file; an x64 PC builds arm64 with --build-only but can't launch it.
  package [--format zip|msix|folder] [--skip-build] [--cert <file.pfx> | --cert-thumbprint <sha1> | --test-cert]
          [--timestamp-url <url>] [--arch x64|arm64] [--jobs <n>] [--env-file <file>]
      Build Release and lay it out with the Windows App Runtime and the C++ runtime next to the exe, so it runs on a
      PC without either installed, in windows/dist/: a zip (default) of that folder, an MSIX, or only the folder.
      --cert-thumbprint signs with a certificate in the user's store (the choice for CI); --cert with a .pfx, imported
      into the user's store for the signing and removed after (its password in NITRO_WINDOWS_CERT_PASSWORD, never on a
      command line); --test-cert with a self-signed certificate for "publisher" it creates in the user's store.
      Signs the exe of a zip or folder, and the .msix (Windows installs only a signed MSIX, whose "publisher" must be
      the certificate's subject). --timestamp-url keeps the signature valid after the certificate expires.
      --skip-build packages the last Release build, if this nitro-ui-windows built it from the current config.
      --arch (default: this PC's) packages that architecture's build with that architecture's runtimes, as
      windows/dist/<Name>-<version>-<arch>.

Global options:
  --root <directory>  Run against a specific app directory instead of the current directory (all but create).
  --env-file <file>   Read the app's NITRO_PUBLIC_* variables from this file instead of its .env files
                      (start, build, run and package). Relative to the app directory.
  --verbose           Print each tool command and all of its output.
  --version, -v       Print the nitro-ui-windows version.
  --help, -h          Show this help message.
`

const GLOBAL_OPTIONS = ['verbose', 'help', 'version']
const BUILD_OPTIONS = ['root', 'arch', 'jobs', 'env-file']
const RUN_OPTIONS = ['release', 'attach', 'build-only', 'skip-build', 'server', 'no-dev-server', ...BUILD_OPTIONS]

/** The options each command takes, besides the global ones. */
export const COMMAND_OPTIONS: Record<string, readonly string[]> = {
  doctor: ['root'],
  init: ['root', 'name', 'app-id', 'publisher'],
  prepare: ['root', 'clean'],
  build: ['release', 'clean', 'symbols', ...BUILD_OPTIONS],
  run: RUN_OPTIONS,
  windows: RUN_OPTIONS,
  package: ['root', 'format', 'skip-build', 'cert', 'cert-thumbprint', 'test-cert', 'timestamp-url', ...BUILD_OPTIONS],
  create: ['no-install', 'package'],
  start: ['root', 'port', 'env-file'],
}

/** `--arch`, checked; undefined (the PC's own architecture) when left out. */
function archOption(value: string | undefined): WindowsArch | undefined {
  return value === undefined ? undefined : parseArch(value, 'x64')
}

function appRoot(path: string): string {
  try {
    return realpathSync(path)
  } catch (error) {
    if (isMissingFile(error)) throw new Error(`Directory not found: ${path}`)
    throw error
  }
}

try {
  const rawArgs = process.argv.slice(2)
  const separatorIndex = rawArgs.indexOf('--')
  const cliArgs = separatorIndex === -1 ? rawArgs : rawArgs.slice(0, separatorIndex)
  const passthroughArgs = separatorIndex === -1 ? [] : rawArgs.slice(separatorIndex + 1)

  const { values, positionals, tokens } = parseArgs({
    args: cliArgs,
    allowPositionals: true,
    tokens: true,
    options: {
      root: { type: 'string' },
      name: { type: 'string' },
      'app-id': { type: 'string' },
      publisher: { type: 'string' },
      clean: { type: 'boolean', default: false },
      release: { type: 'boolean', default: false },
      arch: { type: 'string' },
      jobs: { type: 'string', short: 'j' },
      symbols: { type: 'string' },
      'skip-build': { type: 'boolean', default: false },
      'build-only': { type: 'boolean', default: false },
      attach: { type: 'boolean', default: false },
      server: { type: 'string' },
      'no-dev-server': { type: 'boolean', default: false },
      port: { type: 'string' },
      'env-file': { type: 'string' },
      format: { type: 'string' },
      cert: { type: 'string' },
      'cert-thumbprint': { type: 'string' },
      'test-cert': { type: 'boolean', default: false },
      'timestamp-url': { type: 'string' },
      'no-install': { type: 'boolean', default: false },
      package: { type: 'string' },
      verbose: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
      version: { type: 'boolean', short: 'v', default: false },
    },
  })

  const [command, ...extra] = positionals
  const verbose = values.verbose
  const commandOptions = command === undefined ? undefined : COMMAND_OPTIONS[command]
  if (command !== undefined && commandOptions !== undefined && values.help === false) {
    for (const token of tokens) {
      if (token.kind === 'option' && GLOBAL_OPTIONS.includes(token.name) === false && commandOptions.includes(token.name) === false) {
        throw new Error(`${command} doesn't take ${token.rawName}. Run \`nitro-ui-windows --help\` for each command's options.`)
      }
    }
    // create takes the destination.
    const unexpected = command === 'create' ? extra.slice(1) : extra
    if (unexpected.length > 0) throw new Error(unexpectedArguments(command, unexpected))
    if (passthroughArgs.length > 0 && command !== 'run' && command !== 'windows') {
      throw new Error('Only run takes app arguments after --.')
    }
  }

  if (values.version) {
    const { version } = await import('../package.json')
    console.log(version)
  } else if (values.help || command === undefined) {
    console.log(usage)
  } else {
    const root = command === 'create' ? '' : appRoot(resolve(values.root ?? process.cwd()))
    const envFile = values['env-file'] === undefined ? undefined : resolve(root, values['env-file'])
    switch (command) {
      case 'doctor': {
        const { doctor } = await import('./doctor')
        process.exitCode = await doctor(root)
        break
      }
      case 'init': {
        const { initWindows } = await import('./init')
        await initWindows({ root: root, name: values.name, appId: values['app-id'], publisher: values.publisher })
        break
      }
      case 'prepare': {
        const { prepareWindows } = await import('./prepare')
        await prepareWindows(root, { clean: values.clean, verbose: verbose })
        break
      }
      case 'build': {
        const { buildWindows } = await import('./build')
        await buildWindows({
          root: root,
          release: values.release,
          arch: archOption(values.arch),
          jobs: parseJobs(values.jobs),
          envFile: envFile,
          clean: values.clean,
          symbols: values.symbols === undefined ? undefined : resolve(values.symbols),
          verbose: verbose,
        })
        break
      }
      case 'run':
      case 'windows': {
        if (values['skip-build'] && values['build-only']) throw new Error('Pass either --build-only or --skip-build, not both.')
        if (values.server !== undefined) {
          const conflict = values.release ? '--release (Release apps run their own bundle)' : values['no-dev-server'] ? '--no-dev-server' : values['build-only'] ? '--build-only (nothing is launched)' : undefined
          if (conflict !== undefined) throw new Error(`--server goes with a Debug run that launches the app, not with ${conflict}.`)
        }
        const { runWindows } = await import('./runApp')
        await runWindows({
          root: root,
          release: values.release,
          arch: archOption(values.arch),
          jobs: parseJobs(values.jobs),
          envFile: envFile,
          attach: values.attach,
          buildOnly: values['build-only'],
          skipBuild: values['skip-build'],
          serverURL: values.server,
          noDevServer: values['no-dev-server'],
          appArgs: passthroughArgs,
          verbose: verbose,
        })
        break
      }
      case 'package': {
        const { packageWindows, parsePackageFormat } = await import('./packaging')
        const { parseSigning } = await import('./signing')
        await packageWindows({
          root: root,
          format: parsePackageFormat(values.format),
          skipBuild: values['skip-build'],
          signing: parseSigning({ cert: values.cert === undefined ? undefined : resolve(values.cert), certThumbprint: values['cert-thumbprint'], testCert: values['test-cert'] }),
          timestampUrl: values['timestamp-url'],
          arch: archOption(values.arch),
          jobs: parseJobs(values.jobs),
          envFile: envFile,
          verbose: verbose,
        })
        break
      }
      case 'start': {
        let port: number | undefined
        if (values.port !== undefined) {
          // Decimal digits only: Number() would also take 0x50, 1e3 or 80.0.
          port = /^\d+$/.test(values.port) ? Number(values.port) : Number.NaN
          if (Number.isInteger(port) === false || port < 1 || port > 65535) {
            throw new Error(`Invalid --port "${values.port}". Expected an integer between 1 and 65535.`)
          }
        }
        const { startWindowsDevServer } = await import('./start')
        await startWindowsDevServer({ root: root, port: port, envFile: envFile })
        break
      }
      case 'create': {
        const [destination] = extra
        if (destination === undefined) {
          throw new Error('Specify a project name or directory, for example: bunx nitro-ui-windows create MyApp')
        }
        const { createWindowsApp } = await import('./create')
        await createWindowsApp({ destination: destination, noInstall: values['no-install'], packageSpec: values.package, verbose: verbose })
        break
      }
      default:
        throw new Error(`Unknown command: ${command}. Run \`nitro-ui-windows --help\` for available commands.`)
    }
  }
} catch (error) {
  const message = error instanceof Error ? error.message : String(error)
  console.error(message)
  process.exitCode = 1
}
