import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Runs `body` with a temporary app folder that holds an empty `macos/`. */
export async function withApp(body: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'nitro-macos-app-'))
  try {
    await mkdir(join(root, 'macos'))
    await body(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
