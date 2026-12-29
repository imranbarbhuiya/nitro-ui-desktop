import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import {
  checkSkipEntries,
  downloadArchive,
  fetchedSuiteStamp,
  fetchUpstreamSuite,
  parseSkipList,
  skipTestNamePattern,
  suiteFilePattern,
  SUITE_MEMBERS,
  suiteStamp,
  UPSTREAM_SUITE_COMMITS,
  upstreamArchiveURL,
  upstreamSuiteCommit,
  upstreamTag,
  type SkipEntry,
} from '../upstreamHarness'
import { SUPPORTED_NITRO_UI_VERSION } from '../../packages/desktop-tooling/src/versions'

// The suite only runs on macOS, and its fetch extracts with macOS's tar.
const notMacOS = process.platform !== 'darwin'

const directories: string[] = []
async function temporaryDirectory(): Promise<string> {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'nitro-upstream-suite-test-')))
  directories.push(directory)
  return directory
}
afterEach(async () => {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true })
})

const commit = '0d462c76e77fdb9225004b9da276f9e939e2ec42'
const otherCommit = 'ffffffffffffffffffffffffffffffffffffffff'
const pins = { '0.5.0': commit }

/** A source archive like GitHub's for a commit: every path under `nitro-ui-<commit>/`. */
async function archive(files: Record<string, string>, links: Record<string, string> = {}): Promise<Uint8Array> {
  const directory = await temporaryDirectory()
  const top = `nitro-ui-${commit}`
  for (const [path, contents] of Object.entries(files)) {
    await mkdir(dirname(join(directory, top, path)), { recursive: true })
    await writeFile(join(directory, top, path), contents)
  }
  for (const [path, target] of Object.entries(links)) {
    await mkdir(dirname(join(directory, top, path)), { recursive: true })
    await symlink(target, join(directory, top, path))
  }
  const tar = Bun.spawn(['/usr/bin/tar', '-czf', '-', '-C', directory, top], { stdout: 'pipe', stderr: 'inherit' })
  const bytes = new Uint8Array(await new Response(tar.stdout).arrayBuffer())
  expect(await tar.exited).toBe(0)
  return bytes
}

const suiteFiles = {
  'apps/example/__tests__/fetch.harness.ts': 'fetch tests\n',
  'apps/example/__tests__/testServer.ts': 'helpers\n',
  'apps/example/test-server/server.ts': 'server\n',
  'apps/example/.env': 'NITRO_PUBLIC_EXAMPLE_GREETING=Hello\n',
  'apps/example/app.json': '{}\n',
  'apps/example/src/index.tsx': 'app\n',
  'packages/nitro-ui-harness/src/index.ts': 'harness\n',
}

async function listFiles(directory: string, prefix = ''): Promise<string[]> {
  const files: string[] = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`
    if (entry.isDirectory()) files.push(...(await listFiles(join(directory, entry.name), path)))
    else files.push(path)
  }
  return files.sort()
}

describe('the pinned upstream commit', () => {
  test('exists for the supported NitroUI version, as a full commit SHA', () => {
    // Fails when SUPPORTED_NITRO_UI_VERSION is bumped before the new release's suite was read and pinned.
    expect(upstreamSuiteCommit(SUPPORTED_NITRO_UI_VERSION)).toMatch(/^[0-9a-f]{40}$/)
    for (const [version, pinned] of Object.entries(UPSTREAM_SUITE_COMMITS)) {
      expect(upstreamTag(version)).toBe(`v${version}`)
      expect(pinned).toMatch(/^[0-9a-f]{40}$/)
    }
  })

  test('is the commit the 0.5.0 tag pointed to', () => {
    expect(upstreamSuiteCommit('0.5.0')).toBe('0d462c76e77fdb9225004b9da276f9e939e2ec42')
  })

  test('is the commit the 0.6.1 tag pointed to', () => {
    expect(upstreamSuiteCommit('0.6.1')).toBe('069a53a5bb62a13b3ad681419e7ad5a87550131a')
  })

  test('is the commit the 0.8.0 tag pointed to', () => {
    expect(upstreamSuiteCommit('0.8.0')).toBe('3cb76308541e0ff621db7cb95c15f9bd9ba5d631')
  })

  test('is required: a release without one says how to pin it', () => {
    expect(() => upstreamSuiteCommit('0.6.0', pins)).toThrow(
      "No upstream commit is pinned for NitroUI 0.6.0, so its harness suite can't be fetched. " +
      'Resolve the tag with `git ls-remote https://github.com/margelo/nitro-ui refs/tags/v0.6.0`, read what changed in ' +
      'apps/example/__tests__, apps/example/test-server, apps/example/.env since the last pinned release, and add the commit to UPSTREAM_SUITE_COMMITS in scripts/upstreamHarness.ts.',
    )
    // Not a property every object has.
    expect(() => upstreamSuiteCommit('1.0.0', {})).toThrow('No upstream commit is pinned for NitroUI 1.0.0')
  })

  test('is never looked up for something that is not a release version', () => {
    for (const version of ['main', 'v0.5.0', '0.5', 'latest', '', '0.5.0/../main', '0.5.0 ', 'constructor', '__proto__']) {
      expect(() => upstreamSuiteCommit(version, pins)).toThrow('is not a NitroUI release version')
    }
  })

  test('has to be a full lowercase SHA, not a tag, a branch or a short SHA', () => {
    for (const pinned of ['v0.5.0', 'main', 'refs/tags/v0.5.0', '0d462c7', commit.toUpperCase(), `${commit}0`, `${commit}/../main`, '']) {
      expect(() => upstreamSuiteCommit('0.5.0', { '0.5.0': pinned })).toThrow('is not a full commit SHA')
      expect(() => upstreamArchiveURL(pinned)).toThrow('is not a full commit SHA')
    }
  })

  test("is fetched as that commit's source archive", () => {
    expect(upstreamArchiveURL(commit)).toBe(`https://codeload.github.com/margelo/nitro-ui/tar.gz/${commit}`)
  })

  test('holds the suite in the example app', () => {
    expect([...SUITE_MEMBERS]).toEqual(['apps/example/__tests__', 'apps/example/test-server', 'apps/example/.env'])
  })
})

describe('fetchUpstreamSuite', () => {
  test.skipIf(notMacOS)('takes only the suite from the archive, replaces what was there, and stamps the release and commit', async () => {
    const destination = join(await temporaryDirectory(), 'app/upstream')
    await mkdir(join(destination, '__tests__'), { recursive: true })
    await writeFile(join(destination, '__tests__/removed-upstream.harness.ts'), 'old\n')
    await writeFile(join(destination, 'VERSION'), `0.4.0 ${otherCommit}\n`)
    expect(await fetchedSuiteStamp(destination)).toBe(suiteStamp('0.4.0', otherCommit))
    const requested: string[] = []

    await fetchUpstreamSuite({
      version: '0.5.0',
      destination: destination,
      commits: pins,
      download: async (url) => {
        requested.push(url)
        return archive(suiteFiles)
      },
    })

    expect(requested).toEqual([`https://codeload.github.com/margelo/nitro-ui/tar.gz/${commit}`])
    expect(await listFiles(destination)).toEqual([
      'VERSION',
      'apps/example/.env',
      'apps/example/__tests__/fetch.harness.ts',
      'apps/example/__tests__/testServer.ts',
      'apps/example/test-server/server.ts',
    ])
    expect(await readFile(join(destination, 'apps/example/__tests__/fetch.harness.ts'), 'utf8')).toBe('fetch tests\n')
    expect(await fetchedSuiteStamp(destination)).toBe(`0.5.0 ${commit}`)
  })

  test('a suite fetched for the same release at another commit has another stamp', () => {
    expect(suiteStamp('0.5.0', commit)).not.toBe(suiteStamp('0.5.0', otherCommit))
  })

  test('has no stamp before the first fetch', async () => {
    expect(await fetchedSuiteStamp(join(await temporaryDirectory(), 'upstream'))).toBeUndefined()
  })

  test('fails when the commit does not exist, and leaves the last suite in place', async () => {
    const destination = join(await temporaryDirectory(), 'upstream')
    await mkdir(destination)
    await writeFile(join(destination, 'VERSION'), `0.5.0 ${commit}\n`)
    await expect(
      fetchUpstreamSuite({ version: '0.5.0', destination: destination, commits: { '0.5.0': otherCommit }, download: async () => undefined, platform: 'darwin' }),
    ).rejects.toThrow(`margelo/nitro-ui has no commit ${otherCommit}, which is pinned for NitroUI 0.5.0 (https://codeload.github.com/margelo/nitro-ui/tar.gz/${otherCommit}).`)
    expect(await fetchedSuiteStamp(destination)).toBe(`0.5.0 ${commit}`)
  })

  test('downloads nothing for a release without a pinned commit, or with a pin that is not a commit', async () => {
    let downloads = 0
    const download = async () => {
      downloads += 1
      return undefined
    }
    const destination = join(await temporaryDirectory(), 'upstream')
    const fetchWith = (version: string, commits: Record<string, string>) =>
      fetchUpstreamSuite({ version: version, destination: destination, commits: commits, download: download, platform: 'darwin' })
    await expect(fetchWith('0.6.0', pins)).rejects.toThrow('No upstream commit is pinned for NitroUI 0.6.0')
    await expect(fetchWith('main', pins)).rejects.toThrow('is not a NitroUI release version')
    await expect(fetchWith('0.5.0', { '0.5.0': 'v0.5.0' })).rejects.toThrow('is not a full commit SHA')
    expect(downloads).toBe(0)
  })

  test('says it is macOS only on other platforms, before downloading', async () => {
    let downloads = 0
    const download = async () => {
      downloads += 1
      return undefined
    }
    for (const platform of ['win32', 'linux']) {
      await expect(
        fetchUpstreamSuite({ version: '0.5.0', destination: join(await temporaryDirectory(), 'upstream'), commits: pins, download: download, platform: platform }),
      ).rejects.toThrow("The upstream harness suite is fetched and run on macOS only: it is extracted with macOS's /usr/bin/tar.")
    }
    expect(downloads).toBe(0)
  })

  test.skipIf(notMacOS)('fails when the suite moved upstream', async () => {
    const destination = join(await temporaryDirectory(), 'upstream')
    const withoutServers = { 'apps/example/__tests__/fetch.harness.ts': 'fetch tests\n', 'apps/example/src/index.tsx': 'app\n' }
    await expect(
      fetchUpstreamSuite({ version: '0.5.0', destination: destination, commits: pins, download: () => archive(withoutServers) }),
    ).rejects.toThrow()
    expect(await fetchedSuiteStamp(destination)).toBeUndefined()
  })

  test.skipIf(notMacOS)('refuses an archive whose suite has a symbolic link', async () => {
    const destination = join(await temporaryDirectory(), 'upstream')
    const bytes = archive(suiteFiles, { 'apps/example/__tests__/secrets.harness.ts': '/etc/passwd' })
    await expect(fetchUpstreamSuite({ version: '0.5.0', destination: destination, commits: pins, download: () => bytes })).rejects.toThrow('is not a regular file')
    expect(await fetchedSuiteStamp(destination)).toBeUndefined()
  })
})

describe('downloadArchive', () => {
  /** A local server that answers each request with the next status, and bytes for 200. */
  function server(statuses: number[]): { url: string; requests: () => number; stop: () => void } {
    let requests = 0
    const listener = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch() {
        const status = statuses[Math.min(requests, statuses.length - 1)] ?? 500
        requests += 1
        return status === 200 ? new Response(new Uint8Array([1, 2, 3])) : new Response('no', { status: status })
      },
    })
    return { url: `http://127.0.0.1:${listener.port}/archive`, requests: () => requests, stop: () => void listener.stop(true) }
  }

  test('returns the bytes, and undefined when there is no such archive', async () => {
    const found = server([200])
    const missing = server([404])
    try {
      expect(await downloadArchive(found.url)).toEqual(new Uint8Array([1, 2, 3]))
      expect(await downloadArchive(missing.url)).toBeUndefined()
      expect(missing.requests()).toBe(1)
    } finally {
      found.stop()
      missing.stop()
    }
  })

  test('tries again after a server error', async () => {
    const flaky = server([503, 502, 200])
    try {
      expect(await downloadArchive(flaky.url, { retryDelay: 1 })).toEqual(new Uint8Array([1, 2, 3]))
      expect(flaky.requests()).toBe(3)
    } finally {
      flaky.stop()
    }
  })

  test('gives up after the last attempt, naming the URL and the failure', async () => {
    const down = server([500])
    try {
      await expect(downloadArchive(down.url, { attempts: 2, retryDelay: 1 })).rejects.toThrow(`Downloading ${down.url} failed: HTTP 500`)
      expect(down.requests()).toBe(2)
    } finally {
      down.stop()
    }
  })

  test('does not ask again for what the server refuses', async () => {
    const forbidden = server([403])
    try {
      await expect(downloadArchive(forbidden.url, { retryDelay: 1 })).rejects.toThrow(`Downloading ${forbidden.url} failed: HTTP 403`)
      expect(forbidden.requests()).toBe(1)
    } finally {
      forbidden.stop()
    }
  })

  test('names the URL when nothing answers', async () => {
    const closed = server([200])
    closed.stop()
    await expect(downloadArchive(closed.url, { attempts: 2, retryDelay: 1 })).rejects.toThrow(`Downloading ${closed.url} failed: `)
  })
})

describe('the skip list', () => {
  const entries: SkipEntry[] = [
    { path: ['WebSocket - Close', 'close() fires the closed listener'], reason: 'AppKit closes sockets differently.' },
    { path: ['fetch', 'sends a body with GET (a+b)?'], reason: 'URLSession refuses it.' },
  ]

  test('is read from JSON with comments, and every entry needs a path and a reason', () => {
    expect(parseSkipList('// Nothing is skipped.\n{ "files": [], "skip": [] }\n', 'skip.jsonc')).toEqual({ files: [], skip: [] })
    const files = [{ file: 'apps/example/__tests__/ota.harness.ts', reason: 'No macOS target.' }]
    expect(parseSkipList(JSON.stringify({ files: files, skip: entries }), 'skip.jsonc')).toEqual({ files: files, skip: entries })
    const invalid: unknown[] = [
      { files: [], skip: [{ path: ['a'] }] },
      { files: [], skip: [{ path: ['a'], reason: '  ' }] },
      { files: [], skip: [{ path: [], reason: 'because' }] },
      { files: [], skip: [{ path: 'a › b', reason: 'because' }] },
      { files: [], skip: [{ path: ['a'], reason: 'because', file: 'x' }] },
      { files: [{ file: 'a' }], skip: [] },
      { skip: [] },
      { skipped: [] },
      [],
    ]
    for (const contents of invalid) {
      expect(() => parseSkipList(JSON.stringify(contents), 'skip.jsonc')).toThrow('Invalid skip.jsonc')
    }
  })

  test('refuses the same test twice', () => {
    const [first] = entries
    expect(() => parseSkipList(JSON.stringify({ files: [], skip: [first, first] }), 'skip.jsonc')).toThrow(
      'Invalid skip.jsonc: "WebSocket - Close close() fires the closed listener" is listed twice.',
    )
  })

  test('the checked-in list parses, and each of its entries has a reason', async () => {
    const path = resolve(import.meta.dir, '../macos/upstream-harness-skip.jsonc')
    const { files, skip } = parseSkipList(await readFile(path, 'utf8'), path)
    for (const entry of [...files, ...skip]) expect(entry.reason.length).toBeGreaterThan(10)
  })

  test('the file pattern matches every file of the suite except the listed ones', () => {
    const everyFile = new RegExp(suiteFilePattern('upstream', []))
    expect(everyFile.test('upstream/apps/example/__tests__/ota.harness.ts')).toBe(true)
    expect(everyFile.test('src/upstream/fetch.harness.ts')).toBe(false)
    const pattern = new RegExp(suiteFilePattern('upstream', [{ file: 'apps/example/__tests__/ota.harness.ts', reason: 'because' }]))
    expect(pattern.test('upstream/apps/example/__tests__/ota.harness.ts')).toBe(false)
    for (const file of ['ota.harness.tsx', 'otaXharness.ts', 'my-ota.harness.ts', 'fetch.harness.ts']) {
      expect(pattern.test(`upstream/apps/example/__tests__/${file}`)).toBe(true)
    }
    expect(pattern.test('src/fetch.harness.ts')).toBe(false)
  })

  test('an empty list needs no pattern', () => {
    expect(skipTestNamePattern([])).toBeUndefined()
  })

  test('the pattern matches every test name except the listed ones', () => {
    const pattern = new RegExp(skipTestNamePattern(entries) ?? '')
    // The harness tests the describe names and the test name joined with spaces.
    expect(pattern.test('WebSocket - Close close() fires the closed listener')).toBe(false)
    expect(pattern.test('fetch sends a body with GET (a+b)?')).toBe(false)
    for (const name of [
      'WebSocket - Close closed listener fires exactly once',
      'WebSocket - Close close() fires the closed listener twice',
      'Other WebSocket - Close close() fires the closed listener',
      'fetch sends a body with GET ab',
      'fetch',
      '',
    ]) {
      expect(pattern.test(name)).toBe(true)
    }
  })

  test('refuses a name with a line break, which no line of the report could match', () => {
    const entry = { path: ['WebSocket', 'first line\nsecond line'], reason: 'because' }
    expect(() => parseSkipList(JSON.stringify({ files: [], skip: [entry] }), 'skip.jsonc')).toThrow('skip.0.path.1: a name must be one line')
  })

  const report = [
    ' PASS  upstream/apps/example/__tests__/websocket.harness.ts (1.18 s)',
    '  ✓ WebSocket - Close › closed listener fires exactly once (202 ms)',
    '  \u001B[33m○\u001B[0m \u001B[2mWebSocket - Close › close() fires the closed listener\u001B[0m',
    '  ✓ fetch › sends a body with GET (a+b)? (3 ms)',
  ].join('\n')

  test('an entry that skipped nothing in the report is stale', () => {
    expect(checkSkipEntries(entries, report)).toEqual({ stale: entries.slice(1), ambiguous: [] })
    expect(checkSkipEntries([], report)).toEqual({ stale: [], ambiguous: [] })
    expect(checkSkipEntries(entries, '')).toEqual({ stale: entries, ambiguous: [] })
  })

  test('an entry that skipped tests of the same name in two files is ambiguous', () => {
    const twoFiles = [
      report,
      ' PASS  upstream/apps/example/__tests__/other.harness.ts (0.2 s)',
      '  ○ WebSocket - Close › close() fires the closed listener',
    ].join('\n')
    expect(checkSkipEntries(entries.slice(0, 1), twoFiles)).toEqual({ stale: [], ambiguous: entries.slice(0, 1).map((entry) => ({ entry: entry, tests: 2 })) })
  })
})
