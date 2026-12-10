import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileExists } from '#tooling/files'
import { SUPPORTED_NITRO_UI_VERSION } from '#tooling/versions'
import { createMacOSApp } from '../src/create'
import { notMacOS } from './macosOnly'

let directory: string
let originalPath: string | undefined
let originalCwd: string

beforeEach(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), 'nitro-macos-create-')))
  originalPath = process.env.PATH
  originalCwd = process.cwd()
  // Stands in for `bunx create-nitro-ui@<version> <dir> --no-install`, recording its arguments.
  const bin = join(directory, 'bin')
  await mkdir(bin)
  await writeFile(
    join(bin, 'bunx'),
    `#!/bin/sh\necho "$@" > "${join(directory, 'bunx.args')}"\nmkdir -p "$2"\necho '{"name":"scaffold","dependencies":{"react":"19.3.0"}}' > "$2/package.json"\n`,
  )
  await chmod(join(bin, 'bunx'), 0o755)
  process.env.PATH = `${bin}:${originalPath ?? ''}`
  process.chdir(directory)
})

afterEach(async () => {
  process.chdir(originalCwd)
  process.env.PATH = originalPath
  await rm(directory, { recursive: true, force: true })
})

describe('create', () => {
  test.skipIf(notMacOS)('scaffolds with the supported create-nitro-ui, adds nitro-ui-macos, and runs init', async () => {
    await createMacOSApp({ destination: 'MyApp', noInstall: true })
    const app = join(directory, 'MyApp')
    expect((await readFile(join(directory, 'bunx.args'), 'utf8')).trim()).toBe(`create-nitro-ui@${SUPPORTED_NITRO_UI_VERSION} ${app} --no-install`)

    const { version } = JSON.parse(await readFile(resolve(import.meta.dir, '../package.json'), 'utf8')) as { version: string }
    const manifest = JSON.parse(await readFile(join(app, 'package.json'), 'utf8')) as { dependencies: Record<string, string>; scripts: Record<string, string> }
    expect(manifest.dependencies).toEqual({ 'react': '19.3.0', 'nitro-ui-macos': version })
    expect(manifest.scripts.macos).toBe('nitro-ui-macos run')
    const config = JSON.parse(await readFile(join(app, 'macos/config.json'), 'utf8')) as { name: string; bundleId: string }
    expect(config).toMatchObject({ name: 'MyApp', bundleId: 'com.example.myapp' })
  })

  // The stand-in `bunx` is a shell script found through a `:`-separated PATH, so off macOS the real bunx would run.
  test.skipIf(notMacOS)('--package overrides the nitro-ui-macos dependency', async () => {
    await createMacOSApp({ destination: 'Other', noInstall: true, macosPackageSpec: '/tmp/nitro-ui-macos.tgz' })
    const manifest = JSON.parse(await readFile(join(directory, 'Other/package.json'), 'utf8')) as { dependencies: Record<string, string> }
    expect(manifest.dependencies['nitro-ui-macos']).toBe('/tmp/nitro-ui-macos.tgz')
  })

  test('rejects a name that is not letters and digits before scaffolding anything', async () => {
    await expect(createMacOSApp({ destination: 'my-app', noInstall: true })).rejects.toThrow(
      'Cannot create an app named "my-app". Use a name containing only letters and numbers, starting with a letter.',
    )
    expect(await fileExists(join(directory, 'bunx.args'))).toBe(false)
  })
})
