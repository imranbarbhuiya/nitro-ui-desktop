import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { distributeApp } from '../src/packageApp'
import { notMacOS } from './macosOnly'

let root: string
let originalPath: string | undefined

/** Stand-ins for Apple's tools that record each call in calls.log instead of signing or uploading anything. */
async function stubTools(directory: string): Promise<void> {
  const bin = join(directory, 'bin')
  await mkdir(bin)
  for (const tool of ['xcrun', 'hdiutil', 'codesign', 'ditto']) {
    await writeFile(join(bin, tool), `#!/bin/sh\necho "${tool} $*" >> "${join(directory, 'calls.log')}"\n`)
    await chmod(join(bin, tool), 0o755)
  }
  process.env.PATH = `${bin}:${originalPath ?? ''}`
}

async function calls(): Promise<string[]> {
  return (await readFile(join(root, 'calls.log'), 'utf8')).trimEnd().split('\n').map((line) => line.replaceAll(root, '<root>'))
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nitro-macos-package-'))
  originalPath = process.env.PATH
  await stubTools(root)
  await mkdir(join(root, 'macos/build/release/My App.app/Contents/MacOS'), { recursive: true })
})

afterEach(async () => {
  process.env.PATH = originalPath
  await rm(root, { recursive: true, force: true })
})

const app = (): { root: string; appBundlePath: string; name: string; product: string; version: string } => ({
  root: root,
  appBundlePath: join(root, 'macos/build/release/My App.app'),
  name: 'My App',
  product: 'MyApp',
  version: '1.2.3',
})

describe('package', () => {
  test.skipIf(notMacOS)('notarizes and staples the app before putting it in the disk image, then notarizes the disk image', async () => {
    const dmg = await distributeApp({ ...app(), signIdentity: 'Developer ID Application: Me', notarizeProfile: 'profile' })
    expect(dmg).toBe(join(root, 'macos/build/release/My App-1.2.3.dmg'))
    const log = await calls()
    expect(log.map((line) => line.split(' ').slice(0, 3).join(' '))).toEqual([
      'ditto -c -k',
      'xcrun notarytool submit',
      'xcrun stapler staple',
      'hdiutil create -volname',
      'codesign --force --timestamp',
      'xcrun notarytool submit',
      'xcrun stapler staple',
    ])
    expect(log[1]).toEndWith('MyApp.zip --keychain-profile profile --wait')
    expect(log[2]).toBe('xcrun stapler staple <root>/macos/build/release/My App.app')
    expect(log[6]).toBe('xcrun stapler staple <root>/macos/build/release/My App-1.2.3.dmg')
  })

  test.skipIf(notMacOS)('without a disk image, notarizes and staples only the app', async () => {
    expect(await distributeApp({ ...app(), signIdentity: 'Me', notarizeProfile: 'profile', noDmg: true })).toBeUndefined()
    expect((await calls()).map((line) => line.split(' ')[0])).toEqual(['ditto', 'xcrun', 'xcrun'])
  })

  test.skipIf(notMacOS)('an ad-hoc package only creates the disk image, at --output when given', async () => {
    expect(await distributeApp({ ...app(), output: 'dist/App.dmg' })).toBe(join(root, 'dist/App.dmg'))
    expect((await calls()).map((line) => line.split(' ')[0])).toEqual(['hdiutil'])
  })
})
