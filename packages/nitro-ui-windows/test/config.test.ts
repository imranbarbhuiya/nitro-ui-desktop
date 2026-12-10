import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  deriveAppId,
  deriveExecutableName,
  formatIssues,
  fourPartVersion,
  readWindowsConfig,
  windowsConfigSchema,
  windowsFileNameIssue,
} from '../src/config'
import { WINDOWS_APP_SDK_VERSION } from '../src/windowsAppSdk'

const valid = { name: 'My App', appId: 'com.example.myapp', publisher: 'CN=Example' }

function issues(config: Record<string, unknown>): string {
  const result = windowsConfigSchema.safeParse(config)
  if (result.success) return ''
  return formatIssues(result.error)
}

describe('windowsConfigSchema', () => {
  test('fills in defaults', () => {
    expect(windowsConfigSchema.parse(valid)).toEqual({
      ...valid,
      version: '1.0.0.0',
      minimumWindows: '10.0.19041.0',
      windowsAppSdk: { version: WINDOWS_APP_SDK_VERSION },
      nativeModules: { include: [], exclude: [] },
    })
  })

  test('rejects names Windows cannot use for a file', () => {
    expect(issues({ ...valid, name: 'CON' })).toContain('reserved Windows device name')
    expect(issues({ ...valid, name: 'lpt1.app' })).toContain('reserved Windows device name')
    expect(issues({ ...valid, name: 'My:App' })).toContain('must not contain')
    expect(issues({ ...valid, name: 'My App.' })).toContain('dot or a space')
    expect(issues({ ...valid, name: ' ' })).toContain('empty')
  })

  test('validates the identity, version, and minimum Windows', () => {
    expect(issues({ ...valid, appId: 'my app' })).toContain('appId')
    expect(issues({ ...valid, publisher: 'Example' })).toContain('publisher')
    expect(issues({ ...valid, publisher: 'CN=Example, O=Example Corp' })).toBe('')
    expect(issues({ ...valid, version: '1.2.3.4.5' })).toContain('version')
    expect(issues({ ...valid, version: '70000' })).toContain('version')
    expect(issues({ ...valid, minimumWindows: '10.0.17134.0' })).toContain('10.0.17763.0 or newer')
    expect(issues({ ...valid, minimumWindows: '11' })).toContain('minimumWindows')
  })

  test('pins the Windows App SDK and rejects unknown keys', () => {
    expect(issues({ ...valid, windowsAppSdk: { version: '1.6.0' } })).toContain(`must be "${WINDOWS_APP_SDK_VERSION}"`)
    expect(issues({ ...valid, unknown: true })).not.toBe('')
  })
})

describe('helpers', () => {
  test('pad versions to four parts', () => {
    expect(fourPartVersion('1')).toBe('1.0.0.0')
    expect(fourPartVersion('1.2.3')).toBe('1.2.3.0')
    expect(fourPartVersion('1.2.x')).toBeUndefined()
  })

  test('derive an executable name and app id from a display name', () => {
    expect(windowsFileNameIssue(deriveExecutableName('My: "App"?'))).toBeUndefined()
    expect(deriveAppId('My App')).toMatch(/^[A-Za-z0-9][A-Za-z0-9.-]{2,49}$/)
  })
})

describe('readWindowsConfig', () => {
  let root: string | undefined
  afterEach(async () => {
    if (root !== undefined) await rm(root, { recursive: true, force: true })
  })

  test('reads windows/config.json and app.json from a directory with spaces', async () => {
    root = await mkdtemp(join(tmpdir(), 'nitro ui windows config '))
    await mkdir(join(root, 'windows'))
    await writeFile(join(root, 'windows', 'config.json'), JSON.stringify({ ...valid, version: '2.1' }))
    await writeFile(join(root, 'app.json'), JSON.stringify({ name: 'My App Display', entry: 'src/main.tsx' }))
    const config = await readWindowsConfig(root)
    expect(config.displayName).toBe('My App')
    expect(config.version).toBe('2.1.0.0')
    expect(config.entry).toBe('src/main.tsx')
  })

  test('points at the file and the problem when the config is invalid', async () => {
    root = await mkdtemp(join(tmpdir(), 'nitro ui windows config '))
    await mkdir(join(root, 'windows'))
    await writeFile(join(root, 'windows', 'config.json'), JSON.stringify({ ...valid, name: 'NUL' }))
    await expect(readWindowsConfig(root)).rejects.toThrow(/config\.json[\s\S]*reserved/)
  })
})
