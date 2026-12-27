/**
 * Fetches upstream NitroUI's own harness test suite for one release and decides which of its tests to skip.
 *
 * The suite lives in the upstream repository's example app and isn't published to npm. It is fetched for the pinned
 * NitroUI version into a gitignored folder: nothing from it is committed here or packed into a tarball.
 *
 * The suite is code this repository runs: its test servers run as host processes, and its test files inside the
 * Debug app. So it is fetched by commit, never by tag or branch name, which upstream can move.
 */
import { lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { z } from 'zod'

const UPSTREAM_REPOSITORY = 'margelo/nitro-ui'
/** The upstream app the suite belongs to. The suite keeps its path here, as its tests import upstream packages by relative path. */
export const SUITE_APP = 'apps/example'
/** The parts of the suite in the upstream repository: the test files, the servers its networking tests call, and the app's public environment. */
export const SUITE_MEMBERS = [`${SUITE_APP}/__tests__`, `${SUITE_APP}/test-server`, `${SUITE_APP}/.env`] as const
const STAMP_FILE = 'VERSION'

/**
 * The upstream commit of each NitroUI release whose suite has been read and may run here: the commit the release's
 * `v<version>` tag pointed to at the time. Add a release only after reading what changed in the suite and its test
 * servers since the last one (packages/nitro-ui-macos/CONTRIBUTING.md).
 */
export const UPSTREAM_SUITE_COMMITS: Readonly<Record<string, string>> = {
  '0.5.0': '0d462c76e77fdb9225004b9da276f9e939e2ec42',
  '0.6.1': '069a53a5bb62a13b3ad681419e7ad5a87550131a',
  '0.8.0': '3cb76308541e0ff621db7cb95c15f9bd9ba5d631',
}

/** The upstream git tag of a NitroUI release. Refuses anything that isn't a release version, such as a branch name. */
export function upstreamTag(version: string): string {
  if (/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version) === false) {
    throw new Error(`"${version}" is not a NitroUI release version.`)
  }
  return `v${version}`
}

function assertCommit(commit: string): void {
  if (/^[0-9a-f]{40}$/.test(commit) === false) {
    throw new Error(`"${commit}" is not a full commit SHA (40 lowercase hexadecimal digits). The upstream suite is only fetched by commit.`)
  }
}

/** The pinned upstream commit of a NitroUI release's suite. Throws when the release has none yet. */
export function upstreamSuiteCommit(version: string, commits: Readonly<Record<string, string>> = UPSTREAM_SUITE_COMMITS): string {
  const tag = upstreamTag(version)
  const commit = Object.hasOwn(commits, version) ? commits[version] : undefined
  if (commit === undefined) {
    throw new Error(
      `No upstream commit is pinned for NitroUI ${version}, so its harness suite can't be fetched. ` +
      `Resolve the tag with \`git ls-remote https://github.com/${UPSTREAM_REPOSITORY} refs/tags/${tag}\`, read what changed in ` +
      `${SUITE_MEMBERS.join(', ')} since the last pinned release, and add the commit to UPSTREAM_SUITE_COMMITS in scripts/upstreamHarness.ts.`,
    )
  }
  assertCommit(commit)
  return commit
}

/** The source archive of one upstream commit. */
export function upstreamArchiveURL(commit: string): string {
  assertCommit(commit)
  return `https://codeload.github.com/${UPSTREAM_REPOSITORY}/tar.gz/${commit}`
}

/** What a fetched suite is stamped with: the release and the commit it came from. */
export function suiteStamp(version: string, commit: string): string {
  return `${version} ${commit}`
}

/** The stamp of the suite in `destination`, or `undefined` when there is none. */
export async function fetchedSuiteStamp(destination: string): Promise<string | undefined> {
  try {
    return (await readFile(join(destination, STAMP_FILE), 'utf8')).trim()
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
    throw error
  }
}

async function assertPlainFiles(directory: string): Promise<void> {
  for (const entry of await readdir(directory)) {
    const path = join(directory, entry)
    const information = await lstat(path)
    if (information.isDirectory()) await assertPlainFiles(path)
    else if (information.isFile() === false) throw new Error(`The upstream archive has ${path}, which is not a regular file.`)
  }
}

/** Downloads an archive, trying again after a network error or a server error. `undefined` when it doesn't exist. */
export async function downloadArchive(url: string, options: { attempts?: number; retryDelay?: number } = {}): Promise<Uint8Array | undefined> {
  const attempts = options.attempts ?? 3
  const retryDelay = options.retryDelay ?? 2000
  for (let attempt = 1; ; attempt += 1) {
    let failure: string
    try {
      // The archive comes from this host or not at all.
      const response = await fetch(url, { redirect: 'error' })
      if (response.status === 404) return undefined
      if (response.ok) return new Uint8Array(await response.arrayBuffer())
      failure = `HTTP ${response.status}`
      // Asking again won't change what the server refuses.
      if (response.status < 500 && response.status !== 429) attempt = attempts
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error)
    }
    if (attempt >= attempts) throw new Error(`Downloading ${url} failed: ${failure}`)
    await Bun.sleep(retryDelay * attempt)
  }
}

/**
 * Downloads the suite of NitroUI `version` at its pinned commit and replaces `destination` with it: `SUITE_MEMBERS`
 * at their upstream paths and a `VERSION` stamp. `download` returns the archive's bytes, or `undefined` when there is none.
 * macOS only: the archive is extracted with the system's tar.
 */
export async function fetchUpstreamSuite(options: {
  version: string
  destination: string
  commits?: Readonly<Record<string, string>>
  download?: (url: string) => Promise<Uint8Array | undefined>
  platform?: string
}): Promise<void> {
  const { version, destination } = options
  if ((options.platform ?? process.platform) !== 'darwin') {
    // Other tars take other arguments for member patterns, and GNU tar reads `C:` in a path as a remote host.
    throw new Error("The upstream harness suite is fetched and run on macOS only: it is extracted with macOS's /usr/bin/tar.")
  }
  const commit = upstreamSuiteCommit(version, options.commits)
  const url = upstreamArchiveURL(commit)
  const archive = await (options.download ?? downloadArchive)(url)
  if (archive === undefined) {
    throw new Error(`${UPSTREAM_REPOSITORY} has no commit ${commit}, which is pinned for NitroUI ${version} (${url}).`)
  }

  // The archive is extracted on its own, outside the repository, and only the suite is taken from it.
  const scratch = await mkdtemp(join(tmpdir(), 'nitro-ui-upstream-suite-'))
  try {
    const archivePath = join(scratch, 'source.tar.gz')
    const extracted = join(scratch, 'suite')
    await writeFile(archivePath, archive)
    await mkdir(extracted)
    // Members are `nitro-ui-<commit>/apps/example/...`; the first component goes.
    const members = SUITE_MEMBERS.map((member) => `*/${member}`)
    // By path: a GNU tar earlier in PATH needs other arguments for the member patterns.
    const tar = Bun.spawn(['/usr/bin/tar', '-xzf', archivePath, '-C', extracted, '--strip-components', '1', ...members], {
      stdin: 'ignore',
      stdout: 'ignore',
      stderr: 'pipe',
    })
    const [status, errors] = await Promise.all([tar.exited, new Response(tar.stderr).text()])
    if (status !== 0) throw new Error(`Could not extract the suite from ${url}: ${errors.trim()}`)
    await assertPlainFiles(extracted)
    const found = (await readdir(join(extracted, SUITE_APP))).map((name) => `${SUITE_APP}/${name}`).sort()
    const expected = [...SUITE_MEMBERS].sort()
    if (JSON.stringify(found) !== JSON.stringify(expected)) {
      throw new Error(`Expected ${expected.join(', ')} in ${url}, found ${found.join(', ') || 'nothing'}. Did the upstream suite move?`)
    }
    await writeFile(join(extracted, STAMP_FILE), `${suiteStamp(version, commit)}\n`)
    await rm(destination, { recursive: true, force: true })
    await mkdir(dirname(destination), { recursive: true })
    await rename(extracted, destination).catch(async (error: unknown) => {
      // The temporary directory can be on another volume.
      if ((error instanceof Error && 'code' in error && error.code === 'EXDEV') === false) throw error
      const copy = Bun.spawn(['cp', '-R', extracted, destination], { stdin: 'ignore', stdout: 'ignore', stderr: 'inherit' })
      if ((await copy.exited) !== 0) throw new Error(`Could not copy the suite to ${destination}.`)
    })
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

const oneLine = z.string().min(1).regex(/^[^\n\r]*$/, 'a name must be one line')

const skipListSchema = z.strictObject({
  /** Test files that can't be bundled here, so none of their tests can be skipped by name. */
  files: z.array(z.strictObject({
    /** The file's path in the upstream repository. */
    file: oneLine,
    /** Why it can't be bundled on this platform. */
    reason: z.string().trim().min(1),
  })),
  skip: z.array(z.strictObject({
    /** The test's `describe` names and its own name, outermost first. The report lists a test on one line. */
    path: z.array(oneLine).min(1),
    /** Why it can't pass on this platform. */
    reason: z.string().trim().min(1),
  })),
})

export type SkipList = z.infer<typeof skipListSchema>
export type SkipEntry = SkipList['skip'][number]

/** Reads a skip list (JSON with comments). Every entry needs a reason. */
export function parseSkipList(contents: string, path: string): SkipList {
  const result = skipListSchema.safeParse(Bun.JSONC.parse(contents))
  if (result.success === false) {
    const issues = result.error.issues.map((issue) => `  ${issue.path.join('.')}: ${issue.message}`).join('\n')
    throw new Error(`Invalid ${path}:\n${issues}`)
  }
  const seen = new Set<string>()
  for (const entry of result.data.skip) {
    const name = fullTestName(entry)
    if (seen.has(name)) throw new Error(`Invalid ${path}: "${name}" is listed twice.`)
    seen.add(name)
  }
  return result.data
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
}

/** A test file pattern that matches every file in `folder` except the listed ones. The harness only includes files by pattern. */
export function suiteFilePattern(folder: string, files: SkipList['files']): string {
  const prefix = `^${escapeRegExp(folder)}/`
  if (files.length === 0) return prefix
  return `${prefix}(?!(?:${files.map((entry) => escapeRegExp(entry.file)).join('|')})$)`
}

/** The name the harness matches `--test-name-pattern` against. */
function fullTestName(entry: SkipEntry): string {
  return entry.path.join(' ')
}

/**
 * A `--test-name-pattern` that matches every test except the listed ones, or `undefined` for an empty list.
 * The harness can only include tests by name, so skipping is "include everything that isn't one of these".
 */
export function skipTestNamePattern(entries: readonly SkipEntry[]): string | undefined {
  if (entries.length === 0) return undefined
  const names = entries.map((entry) => escapeRegExp(fullTestName(entry)))
  return `^(?!(?:${names.join('|')})$)`
}

/**
 * Checks the skip list against the harness report, which prints a skipped test as `○ describe › name`.
 *
 * `stale` entries skipped no test: the test was renamed or removed upstream. `ambiguous` entries skipped more than
 * one: the pattern matches by name in every file, so tests of the same name in two files can't be told apart, and
 * one of them would be skipped without a reason of its own.
 */
export function checkSkipEntries(entries: readonly SkipEntry[], report: string): { stale: SkipEntry[]; ambiguous: { entry: SkipEntry; tests: number }[] } {
  const skipped = new Map<string, number>()
  for (const line of report.split('\n')) {
    const match = /^\s*○ (.*?)\s*$/.exec(line.replace(/\u001B\[[0-9;]*m/g, ''))
    if (match?.[1] !== undefined) skipped.set(match[1], (skipped.get(match[1]) ?? 0) + 1)
  }
  const count = (entry: SkipEntry): number => skipped.get(entry.path.join(' › ')) ?? 0
  return {
    stale: entries.filter((entry) => count(entry) === 0),
    ambiguous: entries.filter((entry) => count(entry) > 1).map((entry) => ({ entry: entry, tests: count(entry) })),
  }
}
