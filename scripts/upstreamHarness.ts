/**
 * Fetches upstream NitroUI's own harness test suite for one release and decides which of its tests to skip.
 *
 * The suite lives in the upstream repository's example app and isn't published to npm. It is fetched by git tag for
 * the pinned NitroUI version into a gitignored folder: nothing from it is committed here or packed into a tarball.
 */
import { lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { z } from 'zod'

const UPSTREAM_REPOSITORY = 'margelo/nitro-ui'
/** The folders of the suite in the upstream repository: the test files, and the servers its networking tests call. */
export const SUITE_DIRECTORIES = ['apps/example/__tests__', 'apps/example/test-server'] as const
const VERSION_FILE = 'VERSION'

/** The upstream git tag of a NitroUI release. Refuses anything that isn't a release version, such as a branch name. */
export function upstreamTag(version: string): string {
  if (/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version) === false) {
    throw new Error(`"${version}" is not a NitroUI release version. The upstream suite is only fetched by release tag.`)
  }
  return `v${version}`
}

/** The source archive of a release tag. `refs/tags/` makes a branch of the same name a 404, not a match. */
export function upstreamArchiveURL(version: string): string {
  return `https://codeload.github.com/${UPSTREAM_REPOSITORY}/tar.gz/refs/tags/${upstreamTag(version)}`
}

/** The NitroUI version of the suite in `destination`, or `undefined` when there is none. */
export async function fetchedSuiteVersion(destination: string): Promise<string | undefined> {
  try {
    return (await readFile(join(destination, VERSION_FILE), 'utf8')).trim()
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

/**
 * Downloads the suite of NitroUI `version` and replaces `destination` with it: `__tests__/`, `test-server/` and a
 * `VERSION` file. `download` returns the archive's bytes, or `undefined` when the tag doesn't exist.
 */
export async function fetchUpstreamSuite(options: {
  version: string
  destination: string
  download?: (url: string) => Promise<Uint8Array | undefined>
}): Promise<void> {
  const { version, destination } = options
  const url = upstreamArchiveURL(version)
  const download = options.download ?? (async (archiveURL) => {
    const response = await fetch(archiveURL)
    if (response.status === 404) return undefined
    if (response.ok === false) throw new Error(`Downloading ${archiveURL} failed with HTTP ${response.status}.`)
    return new Uint8Array(await response.arrayBuffer())
  })
  const archive = await download(url)
  if (archive === undefined) {
    throw new Error(`${UPSTREAM_REPOSITORY} has no tag ${upstreamTag(version)} (${url}). The suite is never taken from a branch.`)
  }

  // The archive is extracted on its own, outside the repository, and only the suite's folders are taken from it.
  const scratch = await mkdtemp(join(tmpdir(), 'nitro-ui-upstream-suite-'))
  try {
    const archivePath = join(scratch, 'source.tar.gz')
    const extracted = join(scratch, 'suite')
    await writeFile(archivePath, archive)
    await mkdir(extracted)
    // Members are `nitro-ui-<version>/apps/example/<folder>/...`; three components go.
    const members = SUITE_DIRECTORIES.map((directory) => `*/${directory}`)
    const tar = Bun.spawn(['tar', '-xzf', archivePath, '-C', extracted, '--strip-components', '3', ...members], {
      stdin: 'ignore',
      stdout: 'ignore',
      stderr: 'pipe',
    })
    const [status, errors] = await Promise.all([tar.exited, new Response(tar.stderr).text()])
    if (status !== 0) throw new Error(`Could not extract the suite from ${url}: ${errors.trim()}`)
    await assertPlainFiles(extracted)
    const folders = (await readdir(extracted)).sort()
    const expected = SUITE_DIRECTORIES.map((directory) => directory.split('/').at(-1) ?? '').sort()
    if (JSON.stringify(folders) !== JSON.stringify(expected)) {
      throw new Error(`Expected ${expected.join(' and ')} in ${url}, found ${folders.join(', ') || 'nothing'}. Did the upstream suite move?`)
    }
    await writeFile(join(extracted, VERSION_FILE), `${version}\n`)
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

const skipListSchema = z.strictObject({
  skip: z.array(z.strictObject({
    /** The test's `describe` names and its own name, outermost first. */
    path: z.array(z.string().min(1)).min(1),
    /** Why it can't pass on this platform. */
    reason: z.string().trim().min(1),
  })),
})

export type SkipEntry = z.infer<typeof skipListSchema>['skip'][number]

/** Reads a skip list (JSON with comments). Every entry needs a reason. */
export function parseSkipList(contents: string, path: string): SkipEntry[] {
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
  return result.data.skip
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
  const names = entries.map((entry) => fullTestName(entry).replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'))
  return `^(?!(?:${names.join('|')})$)`
}

/**
 * The entries that no test in the harness report was skipped for. The harness prints a skipped test as
 * `○ describe › name`; an entry without such a line names a test that was renamed or removed upstream.
 */
export function staleSkipEntries(entries: readonly SkipEntry[], report: string): SkipEntry[] {
  const skipped = new Set<string>()
  for (const line of report.split('\n')) {
    const match = /^\s*○ (.*?)\s*$/.exec(line.replace(/\u001B\[[0-9;]*m/g, ''))
    if (match?.[1] !== undefined) skipped.add(match[1])
  }
  return entries.filter((entry) => skipped.has(entry.path.join(' › ')) === false)
}
