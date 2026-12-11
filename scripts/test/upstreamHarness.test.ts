import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import {
  fetchedSuiteVersion,
  fetchUpstreamSuite,
  parseSkipList,
  skipTestNamePattern,
  staleSkipEntries,
  SUITE_DIRECTORIES,
  upstreamArchiveURL,
  upstreamTag,
  type SkipEntry,
} from '../upstreamHarness'
import { SUPPORTED_NITRO_UI_VERSION } from '../../packages/desktop-tooling/src/versions'

const directories: string[] = []
async function temporaryDirectory(): Promise<string> {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'nitro-upstream-suite-test-')))
  directories.push(directory)
  return directory
}
afterEach(async () => {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true })
})

/** A source archive like GitHub's for a tag: every path under `nitro-ui-<version>/`. */
async function archive(version: string, files: Record<string, string>, links: Record<string, string> = {}): Promise<Uint8Array> {
  const directory = await temporaryDirectory()
  const top = `nitro-ui-${version}`
  for (const [path, contents] of Object.entries(files)) {
    await mkdir(dirname(join(directory, top, path)), { recursive: true })
    await writeFile(join(directory, top, path), contents)
  }
  for (const [path, target] of Object.entries(links)) {
    await mkdir(dirname(join(directory, top, path)), { recursive: true })
    await symlink(target, join(directory, top, path))
  }
  const tar = Bun.spawn(['tar', '-czf', '-', '-C', directory, top], { stdout: 'pipe', stderr: 'inherit' })
  const bytes = new Uint8Array(await new Response(tar.stdout).arrayBuffer())
  expect(await tar.exited).toBe(0)
  return bytes
}

const suiteFiles = {
  'apps/example/__tests__/fetch.harness.ts': 'fetch tests\n',
  'apps/example/__tests__/testServer.ts': 'helpers\n',
  'apps/example/test-server/server.ts': 'server\n',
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

describe('the upstream tag', () => {
  test('is the release version with a v', () => {
    expect(upstreamTag('0.5.0')).toBe('v0.5.0')
    expect(upstreamTag('1.0.0-beta.2')).toBe('v1.0.0-beta.2')
    expect(upstreamTag(SUPPORTED_NITRO_UI_VERSION)).toBe(`v${SUPPORTED_NITRO_UI_VERSION}`)
  })

  test('is never a branch or anything else that is not a release version', () => {
    for (const version of ['main', 'v0.5.0', '0.5', 'latest', '', '0.5.0/../main', '0.5.0 ']) {
      expect(() => upstreamTag(version)).toThrow('is not a NitroUI release version')
    }
  })

  test("is fetched from the tag's source archive", () => {
    expect(upstreamArchiveURL('0.5.0')).toBe('https://codeload.github.com/margelo/nitro-ui/tar.gz/refs/tags/v0.5.0')
    expect(() => upstreamArchiveURL('main')).toThrow('is not a NitroUI release version')
  })

  test('holds the suite in the example app', () => {
    expect([...SUITE_DIRECTORIES]).toEqual(['apps/example/__tests__', 'apps/example/test-server'])
  })
})

// The suite only runs on macOS, and its fetch extracts with the system's tar: other platforms' tar takes other
// arguments and reads a drive letter as a remote host.
const notMacOS = process.platform !== 'darwin'

describe('fetchUpstreamSuite', () => {
  test.skipIf(notMacOS)('takes only the suite from the archive, replaces what was there, and records the version', async () => {
    const destination = join(await temporaryDirectory(), 'app/upstream')
    await mkdir(join(destination, '__tests__'), { recursive: true })
    await writeFile(join(destination, '__tests__/removed-upstream.harness.ts'), 'old\n')
    await writeFile(join(destination, 'VERSION'), '0.4.0\n')
    expect(await fetchedSuiteVersion(destination)).toBe('0.4.0')
    const requested: string[] = []

    await fetchUpstreamSuite({
      version: '0.5.0',
      destination: destination,
      download: async (url) => {
        requested.push(url)
        return archive('0.5.0', suiteFiles)
      },
    })

    expect(requested).toEqual(['https://codeload.github.com/margelo/nitro-ui/tar.gz/refs/tags/v0.5.0'])
    expect(await listFiles(destination)).toEqual(['VERSION', '__tests__/fetch.harness.ts', '__tests__/testServer.ts', 'test-server/server.ts'])
    expect(await readFile(join(destination, '__tests__/fetch.harness.ts'), 'utf8')).toBe('fetch tests\n')
    expect(await fetchedSuiteVersion(destination)).toBe('0.5.0')
  })

  test('has no version before the first fetch', async () => {
    expect(await fetchedSuiteVersion(join(await temporaryDirectory(), 'upstream'))).toBeUndefined()
  })

  test('fails when the tag does not exist, and leaves the last suite in place', async () => {
    const destination = join(await temporaryDirectory(), 'upstream')
    await mkdir(destination)
    await writeFile(join(destination, 'VERSION'), '0.5.0\n')
    await expect(fetchUpstreamSuite({ version: '9.9.9', destination: destination, download: async () => undefined })).rejects.toThrow(
      'margelo/nitro-ui has no tag v9.9.9 (https://codeload.github.com/margelo/nitro-ui/tar.gz/refs/tags/v9.9.9). The suite is never taken from a branch.',
    )
    expect(await fetchedSuiteVersion(destination)).toBe('0.5.0')
  })

  test('does not download for something that is not a release version', async () => {
    let downloads = 0
    const download = async () => {
      downloads += 1
      return undefined
    }
    await expect(fetchUpstreamSuite({ version: 'main', destination: join(await temporaryDirectory(), 'upstream'), download: download })).rejects.toThrow(
      'is not a NitroUI release version',
    )
    expect(downloads).toBe(0)
  })

  test.skipIf(notMacOS)('fails when the suite moved upstream', async () => {
    const destination = join(await temporaryDirectory(), 'upstream')
    const withoutServers = { 'apps/example/__tests__/fetch.harness.ts': 'fetch tests\n', 'apps/example/src/index.tsx': 'app\n' }
    await expect(
      fetchUpstreamSuite({ version: '0.5.0', destination: destination, download: () => archive('0.5.0', withoutServers) }),
    ).rejects.toThrow()
    expect(await fetchedSuiteVersion(destination)).toBeUndefined()
  })

  test.skipIf(notMacOS)('refuses an archive whose suite has a symbolic link', async () => {
    const destination = join(await temporaryDirectory(), 'upstream')
    const bytes = archive('0.5.0', suiteFiles, { 'apps/example/__tests__/secrets.harness.ts': '/etc/passwd' })
    await expect(fetchUpstreamSuite({ version: '0.5.0', destination: destination, download: () => bytes })).rejects.toThrow('is not a regular file')
    expect(await fetchedSuiteVersion(destination)).toBeUndefined()
  })
})

describe('the skip list', () => {
  const entries: SkipEntry[] = [
    { path: ['WebSocket - Close', 'close() fires the closed listener'], reason: 'AppKit closes sockets differently.' },
    { path: ['fetch', 'sends a body with GET (a+b)?'], reason: 'URLSession refuses it.' },
  ]

  test('is read from JSON with comments, and every entry needs a path and a reason', () => {
    expect(parseSkipList('// Nothing is skipped.\n{ "skip": [] }\n', 'skip.jsonc')).toEqual([])
    expect(parseSkipList(JSON.stringify({ skip: entries }), 'skip.jsonc')).toEqual(entries)
    const invalid: unknown[] = [
      { skip: [{ path: ['a'] }] },
      { skip: [{ path: ['a'], reason: '  ' }] },
      { skip: [{ path: [], reason: 'because' }] },
      { skip: [{ path: 'a › b', reason: 'because' }] },
      { skip: [{ path: ['a'], reason: 'because', file: 'x' }] },
      { skipped: [] },
      [],
    ]
    for (const contents of invalid) {
      expect(() => parseSkipList(JSON.stringify(contents), 'skip.jsonc')).toThrow('Invalid skip.jsonc')
    }
  })

  test('refuses the same test twice', () => {
    const [first] = entries
    expect(() => parseSkipList(JSON.stringify({ skip: [first, first] }), 'skip.jsonc')).toThrow(
      'Invalid skip.jsonc: "WebSocket - Close close() fires the closed listener" is listed twice.',
    )
  })

  test('the checked-in list parses, and each of its entries has a reason', async () => {
    const path = resolve(import.meta.dir, '../macos/upstream-harness-skip.jsonc')
    for (const entry of parseSkipList(await readFile(path, 'utf8'), path)) expect(entry.reason.length).toBeGreaterThan(10)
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

  test('an entry that skipped nothing in the report is stale', () => {
    const report = [
      ' PASS  upstream/__tests__/websocket.harness.ts (1.18 s)',
      '  ✓ WebSocket - Close › closed listener fires exactly once (202 ms)',
      '  \u001B[33m○\u001B[0m \u001B[2mWebSocket - Close › close() fires the closed listener\u001B[0m',
      '  ✓ fetch › sends a body with GET (a+b)? (3 ms)',
    ].join('\n')
    expect(staleSkipEntries(entries, report)).toEqual(entries.slice(1))
    expect(staleSkipEntries([], report)).toEqual([])
    expect(staleSkipEntries(entries, '')).toEqual(entries)
  })
})
