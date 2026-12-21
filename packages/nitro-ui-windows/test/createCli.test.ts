import { describe, expect, test } from 'bun:test'
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { runCapture } from '#tooling/run'
import { SUPPORTED_NITRO_UI_VERSION } from '#tooling/versions'

const binPath = resolve(import.meta.dir, '../src/bin.js')

describe('CLI create', () => {
  // The stand-in `bun` is a shell script found through a `:`-separated PATH, so on Windows the real one would run.
  test.skipIf(process.platform === 'win32')('passes --no-install, --verbose and --package on to create', async () => {
    const workspace = await realpath(await mkdtemp(join(tmpdir(), 'nitro-windows-create-cli-')))
    try {
      const fakeBin = join(workspace, 'bin')
      await mkdir(fakeBin, { recursive: true })
      const fakeBun = join(fakeBin, 'bun')
      // Only the scaffolder may run: with --no-install, `bun install` would reach this script without a third argument.
      await writeFile(
        fakeBun,
        `#!/bin/sh
set -eu
target="$3"
mkdir -p "$target"
printf '{"name":"demoapp","private":true,"dependencies":{"nitro-ui-core":"0.6.1"}}\\n' > "$target/package.json"
`,
      )
      await chmod(fakeBun, 0o755)

      await writeFile(join(workspace, 'cli.tgz'), '')
      const appDir = join(workspace, 'DemoApp')
      const result = await runCapture(
        [process.execPath, binPath, 'create', appDir, '--no-install', '--verbose', '--package', 'file:./cli.tgz'],
        { cwd: workspace, env: { ...process.env, PATH: `${fakeBin}:${process.env.PATH ?? ''}` } },
      )
      expect(result.exitCode).toBe(0)
      expect(result.stdout).toContain(`$ bun x create-nitro-ui@${SUPPORTED_NITRO_UI_VERSION} ${appDir} --no-install\n`)
      expect(result.stdout).toContain('\n  bun install\n')
      expect(await readFile(join(appDir, 'package.json'), 'utf8')).toContain(`"nitro-ui-windows": "${join(workspace, 'cli.tgz')}"`)
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })
})
