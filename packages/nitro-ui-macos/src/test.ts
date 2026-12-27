import { join, resolve } from 'node:path'
import { assertRegularExpression, harnessHostPath, parseMilliseconds, startHarnessServers } from '#tooling/harness'
import { packageDirectory } from '#tooling/packageDirectory'
import { exitOnSignals, forwardSignals } from '#tooling/run'
import { buildMacOS, type BuildArch } from './build'
import { readMacOSConfig } from './config'
import { resolutionRoots } from './packageDirectory'
import { lastBuild, stopRunningApp } from './runApp'
import type { TestWorkerOptions } from './testWorker'
import { verifyInstalledVersions } from './versions'

interface TestOptions {
  root: string
  /** Regular expressions for the test files to run. Empty runs every `*.harness.ts(x)` file. */
  patterns: string[]
  skipBuild?: boolean
  testNamePattern?: string
  testTimeout?: string
  launchTimeout?: string
  reuseServers?: boolean
  arch?: BuildArch
  jobs?: number
  scratchPath?: string
  /** Replaces the app's `.env` files. */
  envFile?: string
  verbose?: boolean
}

/** Where the app's stdout and stderr go during a test run. */
export function testOutputPath(root: string): string {
  return join(root, '.nitro/macos/logs/test.log')
}

/** The command that runs the harness host under the bundler preload, which builds the test bundle for macOS. */
export function testWorkerCommand(options: { bun: string; preload: string; worker: string; workerOptions: TestWorkerOptions }): string[] {
  return [options.bun, '--preload', options.preload, options.worker, JSON.stringify(options.workerOptions)]
}

/** Builds the Debug app and runs the app's `*.harness.ts(x)` files inside it, like upstream `nitro-ui test`. */
export async function testMacOS(options: TestOptions): Promise<void> {
  const { root, patterns } = options
  const testTimeout = parseMilliseconds(options.testTimeout, '--test-timeout', 5_000)
  const launchTimeout = parseMilliseconds(options.launchTimeout, '--launch-timeout', 120_000)
  for (const pattern of patterns) assertRegularExpression(pattern, 'The file pattern')
  if (options.testNamePattern !== undefined) assertRegularExpression(options.testNamePattern, '--test-name-pattern')
  // Both before the build, which can take minutes: an app without a macOS project first, then one without the harness.
  await readMacOSConfig(root)
  harnessHostPath(root)

  const roots = resolutionRoots(root)
  let build: Awaited<ReturnType<typeof lastBuild>>
  if (options.skipBuild === true) {
    build = await lastBuild(root, false)
    await verifyInstalledVersions({ root: root, searchRoots: roots, layoutEngine: build.config.layoutEngine })
  } else {
    build = await buildMacOS({
      root: root,
      release: false,
      arch: options.arch,
      jobs: options.jobs,
      scratchPath: options.scratchPath,
      envFile: options.envFile,
      verbose: options.verbose,
    })
  }
  const { config, executablePath } = build

  // The servers belong to this process, not to the worker, so they are stopped even if the worker is killed.
  // Until the worker runs, a signal has to end this process through its `exit` listeners, which stop the servers.
  let restoreSignals = exitOnSignals()
  const servers = await startHarnessServers(config.harnessServers, { cwd: root, reuse: options.reuseServers === true })
  let status: number
  try {
    const bundlerDir = packageDirectory('nitro-ui-bundler', roots)
    const command = testWorkerCommand({
      bun: process.execPath,
      preload: resolve(import.meta.dir, 'preload.ts'),
      worker: resolve(import.meta.dir, 'testWorker.ts'),
      workerOptions: {
        root: root,
        entry: resolve(root, config.entry),
        app: { name: config.name, product: config.product },
        executablePath: executablePath,
        outputPath: testOutputPath(root),
        reactCompiler: config.reactCompiler,
        plugins: config.bundlerPlugins,
        envFile: options.envFile,
        patterns: patterns,
        // The native projects never hold the app's tests, and their build trees are large.
        ignored: [resolve(root, config.iosProject), join(root, 'macos'), join(root, '.nitro')],
        testNamePattern: options.testNamePattern,
        testTimeout: testTimeout,
        launchTimeout: launchTimeout,
        serverGroups: servers.groups(),
      },
    })
    if (options.verbose === true) console.log(`$ ${command.join(' ')}`)
    const worker = Bun.spawn(command, {
      cwd: root,
      env: { ...process.env, NITRO_UI_MACOS_BUNDLER_DIRECTORY: bundlerDir },
      stdin: 'ignore',
      stdout: 'inherit',
      stderr: 'inherit',
    })
    // From here the worker takes the signals, stops the app, and exits; this process then stops the servers.
    restoreSignals()
    restoreSignals = forwardSignals(worker)
    status = await worker.exited
    restoreSignals()
    restoreSignals = exitOnSignals()
    // A worker that was killed stopped nothing.
    if (worker.signalCode !== null) await stopRunningApp(root, config)
  } finally {
    await servers.stop()
    restoreSignals()
  }
  if (servers.failure() !== undefined) process.exitCode = 1
  if (status !== 0) process.exitCode = status
}
