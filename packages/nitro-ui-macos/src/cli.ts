#!/usr/bin/env bun
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { isMissingFile } from '#tooling/files'
import { SUPPORTED_NITRO_UI_VERSION } from '#tooling/versions'
import { parseArch, parseJobs } from './build'

const usage = `Usage: nitro-ui-macos <command> [options]

Commands:
  create <AppName> [--no-install] [--package <spec>]
      Create a new NitroUI ${SUPPORTED_NITRO_UI_VERSION} app initialized for macOS: create-nitro-ui, the nitro-ui-macos
      dependency, init, then bun install and prepare (not with --no-install).
      The last segment of <AppName> names the app: ASCII letters and numbers, starting with a letter.
      --package sets the dependency's spec: a version, a URL, or a path to a tarball or folder. Start a relative path
      with ./ or ../: Bun reads dist/folder as a GitHub repository.
  init [--name <Name>] [--bundle-id <id>]
      Add a macos/ project to an existing NitroUI app (never overwrites existing files).
  prepare [--clean]
      Verify NitroUI/nitro-core versions and stage .nitro/macos native packages and autolinking.
  start [--port <port>] [--env-file <file>]
      Start the NitroUI dev server with the macOS platform transform. Debug apps' JS logs stream here.
      In its terminal, d builds and launches the macOS app and shift+d launches the last build.
  build [--release] [--arch arm64|x86_64] [--jobs <n>] [--scratch-path <dir>] [--clean] [--env-file <file>]
      Bundle JS/assets and build macos/build/<config>/<Name>.app.
  run [--release] [--attach] [--build-only | --skip-build] [--server <url>] [--no-dev-server] [-- <app args...>]
      Build and launch the macOS app, replacing a running instance, and return (alias: macos).
      --attach stays attached, streaming the app's output and JS logs, and exits with its exit code.
      --build-only builds without launching; --skip-build (or --launch-only) launches the last build.
      Also takes build's --arch, --jobs, --scratch-path, and --env-file.
  test [file patterns...] [--skip-build] [-t, --test-name-pattern <regex>] [--test-timeout <ms>] [--launch-timeout <ms>] [--reuse-servers]
      Build the Debug app and run the app's *.harness.ts(x) files inside it with nitro-ui-harness.
      Starts the servers in app.json's harness.servers; --reuse-servers uses one that is already listening.
      Also takes build's --arch, --jobs, --scratch-path, and --env-file.
  package [--arch arm64|x86_64] [--jobs <n>] [--scratch-path <dir>] [--sign <identity>] [--notarize <keychain-profile>] [--output <path.dmg>] [--no-dmg] [--env-file <file>]
      Build a Release .app and .dmg (ad-hoc signed by default; hardened runtime with --sign).

Global options:
  --root <directory>  Run against a specific app directory instead of the current directory (all but create).
  --env-file <file>   Read the app's NITRO_PUBLIC_* variables from this file instead of its .env files
                      (start, build, run, test, and package). Relative to the app directory.
  --verbose           Print each tool command and all of its output.
  --version, -v       Print the nitro-ui-macos version.
  --help, -h          Show this help message.
`

const GLOBAL_OPTIONS = ['verbose', 'help', 'version']
const BUILD_OPTIONS = ['root', 'arch', 'jobs', 'scratch-path', 'env-file']
const RUN_OPTIONS = ['release', 'attach', 'build-only', 'skip-build', 'launch-only', 'server', 'no-dev-server', ...BUILD_OPTIONS]

/** The options each command takes, besides the global ones. */
const COMMAND_OPTIONS: Record<string, readonly string[]> = {
  create: ['no-install', 'package'],
  init: ['root', 'name', 'bundle-id'],
  prepare: ['root', 'clean'],
  start: ['root', 'port', 'env-file'],
  build: ['release', 'clean', ...BUILD_OPTIONS],
  run: RUN_OPTIONS,
  macos: RUN_OPTIONS,
  test: ['skip-build', 'test-name-pattern', 'test-timeout', 'launch-timeout', 'reuse-servers', ...BUILD_OPTIONS],
  package: ['sign', 'notarize', 'output', 'no-dmg', ...BUILD_OPTIONS],
}

/** The app directory with symlinks resolved, so paths match the ones macOS reports for the running app. */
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
      'bundle-id': { type: 'string' },
      clean: { type: 'boolean', default: false },
      release: { type: 'boolean', default: false },
      arch: { type: 'string' },
      jobs: { type: 'string', short: 'j' },
      'scratch-path': { type: 'string' },
      'skip-build': { type: 'boolean', default: false },
      'launch-only': { type: 'boolean', default: false },
      'build-only': { type: 'boolean', default: false },
      attach: { type: 'boolean', default: false },
      server: { type: 'string' },
      'no-dev-server': { type: 'boolean', default: false },
      port: { type: 'string' },
      'env-file': { type: 'string' },
      'test-name-pattern': { type: 'string', short: 't' },
      'test-timeout': { type: 'string' },
      'launch-timeout': { type: 'string' },
      'reuse-servers': { type: 'boolean', default: false },
      sign: { type: 'string' },
      notarize: { type: 'string' },
      output: { type: 'string' },
      'no-dmg': { type: 'boolean', default: false },
      'no-install': { type: 'boolean', default: false },
      package: { type: 'string' },
      verbose: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
      version: { type: 'boolean', short: 'v', default: false },
    },
  })

  const [command, target, ...extra] = positionals
  const verbose = values.verbose
  const commandOptions = command === undefined ? undefined : COMMAND_OPTIONS[command]
  if (commandOptions !== undefined && values.help === false) {
    for (const token of tokens) {
      if (token.kind === 'option' && GLOBAL_OPTIONS.includes(token.name) === false && commandOptions.includes(token.name) === false) {
        throw new Error(`${command} doesn't take ${token.rawName}. Run \`nitro-ui-macos --help\` for each command's options.`)
      }
    }
    // test takes any number of file patterns, and create a destination.
    const unexpected = command === 'test' ? [] : command === 'create' ? extra : [target, ...extra].filter((value) => value !== undefined)
    if (unexpected.length > 0) throw new Error(`Unexpected argument for ${command}: ${unexpected.join(' ')}`)
    if (passthroughArgs.length > 0 && command !== 'run' && command !== 'macos') {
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
      case 'init': {
        const { initMacOS } = await import('./init')
        await initMacOS({ root: root, name: values.name, bundleId: values['bundle-id'] })
        break
      }
      case 'prepare': {
        const { prepareMacOS } = await import('./prepare')
        await prepareMacOS(root, { clean: values.clean })
        break
      }
      case 'start': {
        const { startMacOSDevServer } = await import('./start')
        let port: number | undefined
        if (values.port !== undefined) {
          port = Number(values.port)
          if (Number.isInteger(port) === false || port < 1 || port > 65535) {
            throw new Error(`Invalid port "${values.port}". Expected an integer between 1 and 65535.`)
          }
        }
        await startMacOSDevServer({ root: root, port: port, envFile: envFile })
        break
      }
      case 'build': {
        const { buildMacOS } = await import('./build')
        const arch = parseArch(values.arch)
        const jobs = parseJobs(values.jobs)
        await buildMacOS({
          root: root,
          release: values.release,
          arch: arch,
          jobs: jobs,
          scratchPath: values['scratch-path'],
          envFile: envFile,
          clean: values.clean,
          verbose: verbose,
        })
        break
      }
      case 'run':
      case 'macos': {
        const skipBuild = values['skip-build'] || values['launch-only']
        if (skipBuild && values['build-only']) {
          throw new Error('Pass either --build-only or --skip-build, not both.')
        }
        const { runMacOS } = await import('./runApp')
        const arch = parseArch(values.arch)
        const jobs = parseJobs(values.jobs)
        await runMacOS({
          root: root,
          release: values.release,
          arch: arch,
          jobs: jobs,
          scratchPath: values['scratch-path'],
          envFile: envFile,
          skipBuild: skipBuild,
          buildOnly: values['build-only'],
          attach: values.attach,
          serverURL: values.server,
          noDevServer: values['no-dev-server'],
          appArgs: passthroughArgs,
          verbose: verbose,
        })
        break
      }
      case 'test': {
        const { testMacOS } = await import('./test')
        const arch = parseArch(values.arch)
        const jobs = parseJobs(values.jobs)
        await testMacOS({
          root: root,
          patterns: [target, ...extra].filter((value) => value !== undefined),
          skipBuild: values['skip-build'],
          testNamePattern: values['test-name-pattern'],
          testTimeout: values['test-timeout'],
          launchTimeout: values['launch-timeout'],
          reuseServers: values['reuse-servers'],
          arch: arch,
          jobs: jobs,
          scratchPath: values['scratch-path'],
          envFile: envFile,
          verbose: verbose,
        })
        break
      }
      case 'package': {
        const { packageMacOS } = await import('./packageApp')
        const arch = parseArch(values.arch)
        const jobs = parseJobs(values.jobs)
        await packageMacOS({
          root: root,
          arch: arch,
          jobs: jobs,
          scratchPath: values['scratch-path'],
          envFile: envFile,
          signIdentity: values.sign,
          notarizeProfile: values.notarize,
          output: values.output,
          noDmg: values['no-dmg'],
          verbose: verbose,
        })
        break
      }
      case 'create': {
        if (target === undefined) {
          throw new Error('Specify a project name or directory, for example: bunx nitro-ui-macos create MyApp')
        }
        const { createMacOSApp } = await import('./create')
        await createMacOSApp({
          destination: target,
          noInstall: values['no-install'],
          packageSpec: values.package,
          verbose: verbose,
        })
        break
      }
      default:
        throw new Error(`Unknown command: ${command}. Run \`nitro-ui-macos --help\` for available commands.`)
    }
  }
} catch (error) {
  const message = error instanceof Error ? error.message : String(error)
  console.error(message)
  process.exitCode = 1
}
