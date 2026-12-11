#!/usr/bin/env bun
/**
 * Runs upstream NitroUI's harness test suite inside the macOS example app.
 *
 *   bun scripts/macos/upstream-harness.ts fetch                 # fetch the suite at the commit pinned for the NitroUI version
 *   bun scripts/macos/upstream-harness.ts run [--skip-build]    # fetch if needed, then run it
 *
 * The suite goes to apps/macos-example/upstream/ (gitignored). Tests listed in upstream-harness-skip.jsonc are
 * skipped; an entry that skipped nothing fails the run.
 */
import { readFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { forwardSignals } from '../../packages/desktop-tooling/src/run'
import { SUPPORTED_NITRO_UI_VERSION } from '../../packages/desktop-tooling/src/versions'
import { checkSkipEntries, fetchedSuiteStamp, fetchUpstreamSuite, parseSkipList, skipTestNamePattern, suiteStamp, upstreamSuiteCommit } from '../upstreamHarness'

const repoRoot = resolve(import.meta.dir, '../..')
const app = join(repoRoot, 'apps/macos-example')
/** Inside the app, where the harness looks for test files, and named in the app's app.json for the test servers. */
const suiteFolder = 'upstream'
const skipListPath = join(import.meta.dir, 'upstream-harness-skip.jsonc')

async function fetchSuite(force: boolean): Promise<void> {
  const destination = join(app, suiteFolder)
  const commit = upstreamSuiteCommit(SUPPORTED_NITRO_UI_VERSION)
  // A suite fetched for another release, or for a commit that is no longer the pinned one, is replaced.
  if (force === false && (await fetchedSuiteStamp(destination)) === suiteStamp(SUPPORTED_NITRO_UI_VERSION, commit)) return
  console.log(`Fetching the NitroUI ${SUPPORTED_NITRO_UI_VERSION} harness suite (commit ${commit}) into apps/macos-example/${suiteFolder}/...`)
  await fetchUpstreamSuite({ version: SUPPORTED_NITRO_UI_VERSION, destination: destination })
}

async function runSuite(skipBuild: boolean): Promise<number> {
  await fetchSuite(false)
  const skipList = relative(repoRoot, skipListPath)
  const skipped = parseSkipList(await readFile(skipListPath, 'utf8'), skipList)
  const command = [process.execPath, join(repoRoot, 'packages/nitro-ui-macos/src/bin.js'), 'test', '--root', app, `^${suiteFolder}/`]
  if (skipBuild) command.push('--skip-build')
  const pattern = skipTestNamePattern(skipped)
  if (pattern !== undefined) command.push('--test-name-pattern', pattern)

  const child = Bun.spawn(command, { cwd: repoRoot, stdin: 'ignore', stdout: 'pipe', stderr: 'inherit' })
  // A signal that would stop this script goes to the CLI, which stops the app and the test servers.
  const stopForwarding = forwardSignals(child)
  const decoder = new TextDecoder()
  let report = ''
  for await (const chunk of child.stdout) {
    const text = decoder.decode(chunk, { stream: true })
    process.stdout.write(text)
    report += text
  }
  const status = await child.exited
  stopForwarding()
  if (status !== 0) return status

  const { stale, ambiguous } = checkSkipEntries(skipped, report)
  if (stale.length > 0) {
    console.error(`These entries of ${skipList} skipped no test. Remove or rename them:`)
    for (const entry of stale) console.error(`  ${entry.path.join(' › ')}`)
  }
  if (ambiguous.length > 0) {
    console.error(`These entries of ${skipList} skipped more than one test: tests of the same name in several files can't be skipped one by one.`)
    for (const { entry, tests } of ambiguous) console.error(`  ${entry.path.join(' › ')} (${tests} tests)`)
  }
  return stale.length + ambiguous.length > 0 ? 1 : 0
}

try {
  const [command, ...flags] = process.argv.slice(2)
  const unknown = flags.filter((flag) => flag !== '--skip-build')
  if (command === 'fetch' && flags.length === 0) {
    await fetchSuite(true)
  } else if (command === 'run' && unknown.length === 0) {
    process.exitCode = await runSuite(flags.includes('--skip-build'))
  } else {
    throw new Error('Usage: bun scripts/macos/upstream-harness.ts fetch | run [--skip-build]')
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
