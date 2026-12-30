import { spawn, type ChildProcess } from 'node:child_process'
import { closeSync, openSync } from 'node:fs'
import { z } from 'zod'
import { bundlerPluginEntrySchema } from '#tooling/appConfig'
import { displayPath } from '#tooling/files'
import { runHarnessTests } from '#tooling/harness'
import { exitOnSignals } from '#tooling/run'
import { resetAppOutput } from './appLogs'
import { buildLaunchArgs, launchEnvironment, sendSignal, stopRunningApp } from './runApp'

const optionsSchema = z.object({
  root: z.string(),
  entry: z.string(),
  app: z.object({ name: z.string(), product: z.string() }),
  executablePath: z.string(),
  outputPath: z.string(),
  reactCompiler: z.boolean(),
  plugins: z.array(bundlerPluginEntrySchema),
  envFile: z.string().optional(),
  patterns: z.array(z.string()),
  ignored: z.array(z.string()),
  testNamePattern: z.string().optional(),
  testTimeout: z.number(),
  launchTimeout: z.number(),
  /** The process groups of the test servers the CLI started, which this worker ends only if the CLI is killed. */
  serverGroups: z.array(z.number().int().positive()),
})

export type TestWorkerOptions = z.infer<typeof optionsSchema>

/** The launch arguments that make the Debug app load the harness from `serverURL` as a test run. */
export function testLaunchArgs(executablePath: string, serverURL: string): string[] {
  // The dev launcher opens this server without remembering it or saving its bundle, and the app stays in the background.
  return buildLaunchArgs({ executablePath: executablePath, release: false, serverURL: serverURL, appArgs: ['-NitroUITestRun', 'YES'] })
}

async function main(): Promise<void> {
  const [serialized] = process.argv.slice(2)
  if (serialized === undefined) throw new Error('Run the tests with `nitro-ui-macos test`.')
  const options = optionsSchema.parse(JSON.parse(serialized))
  const { root, executablePath, outputPath } = options

  let app: ChildProcess | undefined
  const stopApp = (): void => {
    const running = app
    app = undefined
    // Nothing in a test run needs saving, and an app that hangs would ignore SIGTERM.
    if (running !== undefined && running.exitCode === null && running.signalCode === null) running.kill('SIGKILL')
  }
  // The CLI forwards the signals that would stop it. The `exit` listener of the run stops the app.
  exitOnSignals()
  // The CLI stops the test servers, and the app if this worker is killed. If the CLI itself is killed outright it
  // can do neither, so the run ends here instead of finishing unattended.
  const cli = process.ppid
  const orphanCheck = setInterval(() => {
    if (process.ppid === cli) return
    for (const group of options.serverGroups) sendSignal(-group, 'SIGKILL')
    process.exit(1)
  }, 500)
  orphanCheck.unref()

  await resetAppOutput(outputPath)
  const summary = await runHarnessTests({
    root: root,
    entry: options.entry,
    // The app's loader asks for the iOS bundle; the bundler preload builds it for macOS.
    platform: 'ios',
    reactCompiler: options.reactCompiler,
    plugins: options.plugins,
    envFile: options.envFile,
    patterns: options.patterns,
    ignored: options.ignored,
    testNamePattern: options.testNamePattern,
    testTimeout: options.testTimeout,
    launchTimeout: options.launchTimeout,
    stopApp: stopApp,
    launch: async (serverURL) => {
      stopApp()
      // Also a copy started with `run`, as `run` itself would replace it.
      await stopRunningApp(root, options.app)
      const [executable, ...args] = testLaunchArgs(executablePath, serverURL)
      if (executable === undefined) throw new Error('Internal error: missing executable path.')
      const output = openSync(outputPath, 'a')
      try {
        const child = spawn(executable, args, { cwd: root, env: launchEnvironment(process.env), stdio: ['ignore', output, output] })
        app = child
        const exited = new Promise<void>((resolve) => {
          const report = (message: string): void => {
            // Not when this worker stopped it. The harness only reports that the app disconnected.
            if (app !== child) return
            console.error(message)
            resolve()
          }
          child.once('error', (error) => report(`Could not launch ${displayPath(executablePath)}: ${error.message}`))
          child.once('exit', (code, signal) => report(`The app exited with ${signal ?? `status ${code}`}. Its output is in ${displayPath(outputPath)}.`))
        })
        return { exited: exited }
      } finally {
        closeSync(output)
      }
    },
  })
  if (summary.files.failed > 0) process.exitCode = 1
}

if (import.meta.main) {
  try {
    await main()
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}
