import { expect, test } from 'bun:test'
import { cp, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const repoRoot = resolve(import.meta.dir, '../..')
const packages = {
  'desktop-tooling': { name: '@nitro-ui-desktop/tooling' },
  cli: { name: 'cli', imports: { '#tooling/*': '@nitro-ui-desktop/tooling/*' } },
}

function run(command: string[], cwd: string): void {
  const result = Bun.spawnSync(command, { cwd: cwd, stdout: 'pipe', stderr: 'pipe' })
  if (result.exitCode !== 0) throw new Error(`${command.join(' ')} failed: ${result.stderr.toString()}`)
}

// A small checkout, because the script packs the tooling next to it.
async function withCheckout(check: (checkout: string) => Promise<void>): Promise<void> {
  const checkout = await mkdtemp(join(tmpdir(), 'nitro-pack-test-'))
  try {
    await mkdir(join(checkout, 'scripts'))
    await cp(join(repoRoot, 'scripts/pack.ts'), join(checkout, 'scripts/pack.ts'))
    await symlink(join(repoRoot, 'node_modules'), join(checkout, 'node_modules'), 'junction')
    for (const [name, manifest] of Object.entries(packages)) {
      await mkdir(join(checkout, 'packages', name, 'src'), { recursive: true })
      await writeFile(join(checkout, 'packages', name, 'package.json'), JSON.stringify(manifest))
      await writeFile(join(checkout, 'packages', name, 'src/tracked.ts'), '')
    }
    run(['git', 'init', '--quiet'], checkout)
    run(['git', 'add', 'packages'], checkout)
    await check(checkout)
  } finally {
    await rm(checkout, { recursive: true, force: true })
  }
}

test('stages neither the untracked files of a package nor those of the shared tooling', async () => {
  await withCheckout(async (checkout) => {
    for (const name of Object.keys(packages)) await writeFile(join(checkout, 'packages', name, 'src/notes.txt'), '')

    run([process.execPath, 'scripts/pack.ts', 'packages/cli', '--stage', 'stage'], checkout)
    expect((await readdir(join(checkout, 'stage/src'))).toSorted()).toEqual(['shared', 'tracked.ts'])
    expect(await readdir(join(checkout, 'stage/src/shared'))).toEqual(['tracked.ts'])
  })
})

test('stops when git fails in a checkout, instead of packing untracked files', async () => {
  await withCheckout(async (checkout) => {
    await writeFile(join(checkout, '.git/index'), 'not an index')
    expect(() => run([process.execPath, 'scripts/pack.ts', 'packages/cli', '--stage', 'stage'], checkout)).toThrow(/git could not list the tracked files/)
  })
})
