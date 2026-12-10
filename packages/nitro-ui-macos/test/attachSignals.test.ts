import { describe, expect, test } from 'bun:test'
import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { runCapture } from '#tooling/run'
import { notMacOS } from './macosOnly'

const binPath = resolve(import.meta.dir, '../src/bin.js')

/** An app whose "executable" is a script that reports the signal it gets and exits with status 7. */
async function createFakeApp(): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'nitro-macos-attach-')))
  await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'attach-app' }))
  await mkdir(join(root, 'macos/build/debug/Attach.app/Contents/MacOS'), { recursive: true })
  await writeFile(join(root, 'macos/config.json'), JSON.stringify({ name: 'Attach', product: 'Attach', bundleId: 'com.example.attach' }))
  const executable = join(root, 'macos/build/debug/Attach.app/Contents/MacOS/Attach')
  await writeFile(executable, "#!/bin/sh\ntrap 'echo app got TERM; exit 7' TERM\necho app ready\nwhile :; do sleep 0.1; done\n")
  await chmod(executable, 0o755)
  return root
}

/** PIDs of processes whose arguments mention `text`. */
async function processesMentioning(text: string): Promise<number[]> {
  const ps = await runCapture(['ps', '-axww', '-o', 'pid=,args='], { cwd: '/' })
  return ps.stdout
    .split('\n')
    .filter((line) => line.includes(text))
    .map((line) => Number.parseInt(line.trim(), 10))
}

describe('run --attach', () => {
  test.skipIf(notMacOS)('forwards SIGTERM to the app, waits for it, exits with its status, and stops log stream', async () => {
    const root = await createFakeApp()
    try {
      const cli = Bun.spawn([process.execPath, binPath, 'run', '--attach', '--skip-build', '--no-dev-server', '--root', root], {
        cwd: root,
        stdout: 'pipe',
        stderr: 'pipe',
      })
      const stdout = cli.stdout.getReader()
      const decoder = new TextDecoder()
      let output = ''
      while (output.includes('app ready') === false) {
        const { value, done } = await stdout.read()
        if (done) break
        output += decoder.decode(value, { stream: true })
      }
      expect(output).toContain('app ready')

      cli.kill('SIGTERM')
      const status = await Promise.race([cli.exited, Bun.sleep(10_000).then(() => 'still running' as const)])
      expect(status).toBe(7)
      const rest = await Promise.race([stdout.read(), Bun.sleep(1000).then(() => undefined)])
      if (rest?.value !== undefined) output += decoder.decode(rest.value)
      expect(output).toContain('app got TERM')
      expect(await processesMentioning(root)).toEqual([])
    } finally {
      for (const pid of await processesMentioning(root)) process.kill(pid, 'SIGKILL')
      await rm(root, { recursive: true, force: true })
    }
  }, 30_000)
})
