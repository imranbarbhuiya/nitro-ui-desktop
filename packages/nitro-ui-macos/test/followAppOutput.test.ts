import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { followAppOutput, resetAppOutput } from '../src/appLogs'

let directory: string
let printed: string
const originalWrite = process.stdout.write.bind(process.stdout)

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'nitro-macos-follow-'))
  printed = ''
  process.stdout.write = ((chunk: string | Uint8Array): boolean => {
    printed += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
    return true
  }) as typeof process.stdout.write
})

afterEach(async () => {
  process.stdout.write = originalWrite
  await rm(directory, { recursive: true, force: true })
})

async function until(expected: string): Promise<void> {
  for (let attempt = 0; attempt < 40 && printed !== expected; attempt++) await Bun.sleep(50)
  expect(printed).toBe(expected)
}

describe('following the app output file', () => {
  test('skips what an earlier session wrote, then prints new output and each new launch from the start', async () => {
    const path = join(directory, 'debug.log')
    await writeFile(path, 'old session\n')
    const stop = followAppOutput(path)
    try {
      await Bun.sleep(300)
      await appendFile(path, 'first\n')
      await until('first\n')

      await resetAppOutput(path)
      await appendFile(path, 'relaunched\n')
      await until('first\nrelaunched\n')
    } finally {
      stop()
    }
  })

  test('waits for the file and prints it from the start once a launch creates it', async () => {
    const path = join(directory, 'logs/debug.log')
    const stop = followAppOutput(path)
    try {
      await Bun.sleep(300)
      await resetAppOutput(path)
      await appendFile(path, 'launched\n')
      await until('launched\n')
    } finally {
      stop()
    }
  })
})
