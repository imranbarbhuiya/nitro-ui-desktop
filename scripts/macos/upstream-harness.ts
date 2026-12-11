#!/usr/bin/env bun
/**
 * Runs upstream NitroUI's harness test suite inside the macOS example app.
 *
 *   bun scripts/macos/upstream-harness.ts fetch                 # fetch the suite for the pinned NitroUI version
 *   bun scripts/macos/upstream-harness.ts run [--skip-build]    # fetch if needed, then run it
 *
 * The suite goes to apps/macos-example/upstream/ (gitignored). Tests listed in upstream-harness-skip.jsonc are
 * skipped; an entry that skipped nothing fails the run.
 */
import { readFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { runLines } from '../../packages/desktop-tooling/src/run'
import { SUPPORTED_NITRO_UI_VERSION } from '../../packages/desktop-tooling/src/versions'
import { fetchedSuiteVersion, fetchUpstreamSuite, parseSkipList, skipTestNamePattern, staleSkipEntries, upstreamTag } from '../upstreamHarness'

const repoRoot = resolve(import.meta.dir, '../..')
const app = join(repoRoot, 'apps/macos-example')
/** Inside the app, where the harness looks for test files, and named in the app's app.json for the test servers. */
const suiteFolder = 'upstream'
const skipListPath = join(import.meta.dir, 'upstream-harness-skip.jsonc')

async function fetchSuite(force: boolean): Promise<void> {
  const destination = join(app, suiteFolder)
  if (force === false && (await fetchedSuiteVersion(destination)) === SUPPORTED_NITRO_UI_VERSION) return
  console.log(`Fetching the NitroUI ${upstreamTag(SUPPORTED_NITRO_UI_VERSION)} harness suite into apps/macos-example/${suiteFolder}/...`)
  await fetchUpstreamSuite({ version: SUPPORTED_NITRO_UI_VERSION, destination: destination })
}

async function runSuite(skipBuild: boolean): Promise<number> {
  await fetchSuite(false)
  const skipped = parseSkipList(await readFile(skipListPath, 'utf8'), relative(repoRoot, skipListPath))
  const command = [process.execPath, join(repoRoot, 'packages/nitro-ui-macos/src/bin.js'), 'test', '--root', app, `^${suiteFolder}/`]
  if (skipBuild) command.push('--skip-build')
  const pattern = skipTestNamePattern(skipped)
  if (pattern !== undefined) command.push('--test-name-pattern', pattern)
  const { status, output } = await runLines(command, { cwd: repoRoot, onLine: (line) => console.log(line) })
  if (status !== 0) return status
  const stale = staleSkipEntries(skipped, output)
  if (stale.length > 0) {
    console.error(`These entries of ${relative(repoRoot, skipListPath)} skipped no test. Remove or rename them:`)
    for (const entry of stale) console.error(`  ${entry.path.join(' › ')}`)
    return 1
  }
  return 0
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
