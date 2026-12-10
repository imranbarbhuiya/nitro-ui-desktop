import { describe, expect, test } from 'bun:test'
import { mkdtemp, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { convertPngIcon } from '../src/build'
import { notMacOS } from './macosOnly'

// A 1×1 opaque PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

describe('PNG app icon', () => {
  test.skipIf(notMacOS)('converts once and reuses the .icns until the PNG changes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nitro-macos-icon-test-'))
    try {
      const png = join(root, 'icon.png')
      await writeFile(png, PNG)
      const cached = join(root, '.nitro/macos/icon/AppIcon.icns')

      await convertPngIcon({ root: root, iconSource: png })
      const first = await stat(cached)
      expect(first.size).toBeGreaterThan(0)

      await convertPngIcon({ root: root, iconSource: png })
      expect((await stat(cached)).mtimeMs).toBe(first.mtimeMs)

      const later = new Date(Date.now() + 5000)
      await utimes(png, later, later)
      await convertPngIcon({ root: root, iconSource: png })
      expect((await stat(cached)).mtimeMs).not.toBe(first.mtimeMs)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }, 30_000)
})
