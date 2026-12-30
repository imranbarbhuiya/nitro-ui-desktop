import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const script = resolve(import.meta.dir, '../windows/checkSkips.ts')
const covered = 'mouse: the window is covered there (by "Terminal" (WindowsTerminal.exe)), so no pointer input was injected'
const acrylic =
  "glass: the material shows what is behind it blurred: the stripes' edges under the card are gradients, not steps: the acrylic draws its solid fallback color: the card is #202020"

let directory: string
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'nitro-check-skips-test-'))
})
afterAll(async () => {
  await rm(directory, { recursive: true, force: true })
})

function check(file: string, allowCovered: number): number {
  return Bun.spawnSync([process.execPath, script, file, '--label', 'Debug', '--allow-covered', `${allowCovered}`]).exitCode
}

async function checkSkipped(skipped: string[], allowCovered: number): Promise<number> {
  const file = join(directory, 'result.json')
  await writeFile(file, JSON.stringify({ checksPassed: 1, checksFailed: 0, checksSkipped: skipped.length, skipped: skipped }))
  return check(file, allowCovered)
}

test('passes without skips and with the acrylic fallback skip', async () => {
  expect(await checkSkipped([], 0)).toBe(0)
  expect(await checkSkipped([acrylic], 0)).toBe(0)
})

test('allows as many checks covered by another window as it is told', async () => {
  expect(await checkSkipped([covered], 0)).toBe(1)
  expect(await checkSkipped([covered, covered, covered], 3)).toBe(0)
  expect(await checkSkipped([covered, covered, covered, covered], 3)).toBe(1)
})

test("fails on any other skip, and on a covering window that is or may be the app's own", async () => {
  expect(await checkSkipped(['tap: something else'], 3)).toBe(1)
  expect(await checkSkipped([covered.replace('WindowsTerminal.exe', 'NitroUIExample.exe')], 3)).toBe(1)
  expect(await checkSkipped([covered.replace('WindowsTerminal.exe', '?')], 3)).toBe(1)
  expect(await checkSkipped(['tap: the window is covered there (by no window), so no pointer input was injected'], 3)).toBe(1)
})

test('fails on a result that is missing, cut short or without its skips', async () => {
  expect(check(join(directory, 'missing.json'), 3)).toBe(1)
  await writeFile(join(directory, 'cut.json'), '{ "checksPassed": 1,')
  expect(check(join(directory, 'cut.json'), 3)).toBe(1)
  await writeFile(join(directory, 'partial.json'), '{ "checksPassed": 1, "checksFailed": 0, "checksSkipped": 1 }')
  expect(check(join(directory, 'partial.json'), 3)).toBe(1)
})
