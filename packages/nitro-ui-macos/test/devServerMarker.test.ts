import { describe, expect, test } from 'bun:test'
import { readFile, writeFile } from 'node:fs/promises'
import { devServerMarkerPath, isMacOSDevServer, writeDevServerMarker } from '../src/devServerMarker'
import { withApp } from './withApp'

describe('dev server marker', () => {
  test('recognises this app\'s running macOS dev server on its port only', async () => {
    await withApp(async (root) => {
      expect(await isMacOSDevServer(root, 'http://localhost:8081')).toBe(false)
      const remove = await writeDevServerMarker(root, 8081)
      expect(JSON.parse(await readFile(devServerMarkerPath(root), 'utf8'))).toEqual({ pid: process.pid, port: 8081 })
      expect(await isMacOSDevServer(root, 'http://localhost:8081')).toBe(true)
      expect(await isMacOSDevServer(root, 'http://127.0.0.1:8081/')).toBe(true)
      expect(await isMacOSDevServer(root, 'http://localhost:8082')).toBe(false)
      remove()
      expect(await isMacOSDevServer(root, 'http://localhost:8081')).toBe(false)
    })
  })

  test('treats a record left by a server that is gone as not running', async () => {
    await withApp(async (root) => {
      const exited = Bun.spawn(['true'])
      await exited.exited
      await writeDevServerMarker(root, 8081).then((remove) => process.off('exit', remove))
      await writeFile(devServerMarkerPath(root), JSON.stringify({ pid: exited.pid, port: 8081 }))
      expect(await isMacOSDevServer(root, 'http://localhost:8081')).toBe(false)
      await writeFile(devServerMarkerPath(root), 'not json')
      expect(await isMacOSDevServer(root, 'http://localhost:8081')).toBe(false)
    })
  })

  test('does not remove a record a newer server wrote', async () => {
    await withApp(async (root) => {
      const remove = await writeDevServerMarker(root, 8081)
      await writeFile(devServerMarkerPath(root), JSON.stringify({ pid: 1, port: 8082 }))
      remove()
      expect(JSON.parse(await readFile(devServerMarkerPath(root), 'utf8'))).toEqual({ pid: 1, port: 8082 })
    })
  })

  test('leaves a malformed record alone when the server stops', async () => {
    await withApp(async (root) => {
      const remove = await writeDevServerMarker(root, 8081)
      await writeFile(devServerMarkerPath(root), 'not json')
      expect(() => remove()).not.toThrow()
      expect(await readFile(devServerMarkerPath(root), 'utf8')).toBe('not json')
    })
  })

  test('cannot check a server on another host', async () => {
    await withApp(async (root) => {
      expect(await isMacOSDevServer(root, 'http://192.168.1.20:8081')).toBeUndefined()
    })
  })
})
