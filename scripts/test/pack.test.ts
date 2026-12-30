import { expect, test } from 'bun:test'
import { cp, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const repoRoot = resolve(import.meta.dir, '../..')

function run(command: string[], cwd: string): void {
  const result = Bun.spawnSync(command, { cwd: cwd, stdout: 'pipe', stderr: 'pipe' })
  if (result.exitCode !== 0) throw new Error(`${command.join(' ')} failed: ${result.stderr.toString()}`)
}

test('stages neither the untracked files of a package nor those of the shared tooling', async () => {
  // A small checkout, because the script packs the tooling next to it.
  const checkout = await mkdtemp(join(tmpdir(), 'nitro-pack-test-'))
  try {
    await mkdir(join(checkout, 'scripts'))
    await cp(join(repoRoot, 'scripts/pack.ts'), join(checkout, 'scripts/pack.ts'))
    await symlink(join(repoRoot, 'node_modules'), join(checkout, 'node_modules'), 'junction')
    const packages = {
      'desktop-tooling': { name: '@nitro-ui-desktop/tooling' },
      cli: { name: 'cli', imports: { '#tooling/*': '@nitro-ui-desktop/tooling/*' } },
    }
    for (const [name, manifest] of Object.entries(packages)) {
      await mkdir(join(checkout, 'packages', name, 'src'), { recursive: true })
      await writeFile(join(checkout, 'packages', name, 'package.json'), JSON.stringify(manifest))
      await writeFile(join(checkout, 'packages', name, 'src/tracked.ts'), '')
    }
    run(['git', 'init', '--quiet'], checkout)
    run(['git', 'add', 'packages'], checkout)
    for (const name of Object.keys(packages)) await writeFile(join(checkout, 'packages', name, 'src/notes.txt'), '')

    run([process.execPath, 'scripts/pack.ts', 'packages/cli', '--stage', 'stage'], checkout)
    expect((await readdir(join(checkout, 'stage/src'))).toSorted()).toEqual(['shared', 'tracked.ts'])
    expect(await readdir(join(checkout, 'stage/src/shared'))).toEqual(['tracked.ts'])
  } finally {
    await rm(checkout, { recursive: true, force: true })
  }
})
