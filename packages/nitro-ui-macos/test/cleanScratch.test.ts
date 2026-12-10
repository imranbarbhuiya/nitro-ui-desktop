import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { directoryExists, fileExists } from '#tooling/files'
import { cleanScratchDirectory } from '../src/build'

describe('build --clean with --scratch-path', () => {
  test('deletes a SwiftPM build directory, and refuses anything else', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'nitro-macos-scratch-'))
    try {
      const root = join(parent, 'app')
      await mkdir(join(root, 'macos'), { recursive: true })
      await writeFile(join(root, 'package.json'), '{}')

      const scratch = join(parent, 'scratch')
      await mkdir(join(scratch, 'debug'), { recursive: true })
      await writeFile(join(scratch, 'workspace-state.json'), '{}')
      await cleanScratchDirectory(scratch, root)
      expect(await directoryExists(scratch)).toBe(false)
      await cleanScratchDirectory(scratch, root)

      const notSwiftPM = join(parent, 'documents')
      await mkdir(notSwiftPM)
      await expect(cleanScratchDirectory(notSwiftPM, root)).rejects.toThrow("isn't a SwiftPM build directory")
      await writeFile(join(parent, 'workspace-state.json'), '{}')
      await expect(cleanScratchDirectory(parent, root)).rejects.toThrow("isn't a SwiftPM build directory")
      await expect(cleanScratchDirectory(root, root)).rejects.toThrow("isn't a SwiftPM build directory")
      expect(await fileExists(join(root, 'package.json'))).toBe(true)
    } finally {
      await rm(parent, { recursive: true, force: true })
    }
  })
})
