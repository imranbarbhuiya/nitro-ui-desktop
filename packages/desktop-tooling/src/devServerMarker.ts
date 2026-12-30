import { readFileSync, rmSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { isMissingFile } from './files'
import type { DesktopPlatform } from './inlinePlatform'

const markerSchema = z.object({ pid: z.number().int().positive(), port: z.number().int().positive() })

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '0.0.0.0'])

/**
 * Written by a desktop CLI's `start` while its dev server runs (`.nitro/<platform>/dev-server.json`), so its `run` can
 * tell it from an upstream `nitro-ui start` server, which serves the iOS bundle.
 */
export function devServerMarkerPath(root: string, platform: DesktopPlatform): string {
  return join(root, `.nitro/${platform}/dev-server.json`)
}

/** Records that this process serves `platform` bundles on `port`. Returns a function that removes the record. */
export async function writeDevServerMarker(root: string, platform: DesktopPlatform, port: number): Promise<() => void> {
  const path = devServerMarkerPath(root, platform)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `${JSON.stringify({ pid: process.pid, port: port })}\n`)
  const remove = (): void => {
    process.off('exit', remove)
    let contents: string
    try {
      contents = readFileSync(path, 'utf8')
    } catch (error) {
      if (isMissingFile(error)) return
      throw error
    }
    // A newer `start` for the same app owns the file now; leave a record that isn't ours, even a malformed one.
    if (parseMarker(contents)?.pid !== process.pid) return
    rmSync(path, { force: true })
  }
  process.on('exit', remove)
  return remove
}

function parseMarker(contents: string): z.infer<typeof markerSchema> | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(contents)
  } catch {
    return undefined
  }
  const marker = markerSchema.safeParse(parsed)
  return marker.success ? marker.data : undefined
}

export function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: the process exists but belongs to another user.
    return error instanceof Error && 'code' in error && error.code === 'EPERM'
  }
}

/**
 * Whether the dev server at `serverURL` is this app's `start` for `platform`. `undefined` when the server runs on
 * another host, where there is no record to check.
 */
export async function isDesktopDevServer(root: string, platform: DesktopPlatform, serverURL: string): Promise<boolean | undefined> {
  const url = new URL(serverURL)
  if (LOCAL_HOSTS.has(url.hostname) === false) return undefined
  let contents: string
  try {
    contents = await readFile(devServerMarkerPath(root, platform), 'utf8')
  } catch (error) {
    if (isMissingFile(error)) return false
    throw error
  }
  const marker = parseMarker(contents)
  if (marker === undefined) return false
  const port = url.port === '' ? (url.protocol === 'https:' ? 443 : 80) : Number(url.port)
  return marker.port === port && isRunning(marker.pid)
}
