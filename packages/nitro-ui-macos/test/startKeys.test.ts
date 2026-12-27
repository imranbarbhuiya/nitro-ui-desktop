import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { runCapture } from '#tooling/run'
import { launchCommand, launchKeys, START_PORT_VARIABLE, START_ROOT_VARIABLE } from '../src/startKeys'

const target = { bun: '/usr/local/bin/bun', cli: '/pkg/src/cli.ts', root: '/Users/me/My App', port: '8082' }

describe('launchCommand', () => {
  test('runs the app for the same root against the running dev server', () => {
    expect(launchCommand({ ...target, skipBuild: false })).toEqual([
      '/usr/local/bin/bun',
      '/pkg/src/cli.ts',
      'run',
      '--root',
      '/Users/me/My App',
      '--server',
      'http://localhost:8082',
    ])
  })

  test('skips the build for shift+d', () => {
    expect(launchCommand({ ...target, skipBuild: true })).toEqual([
      '/usr/local/bin/bun',
      '/pkg/src/cli.ts',
      'run',
      '--root',
      '/Users/me/My App',
      '--server',
      'http://localhost:8082',
      '--skip-build',
    ])
  })
})

describe('launchKeys', () => {
  test('d builds and launches, shift+d launches the last build', () => {
    expect(launchKeys(target)).toEqual([
      { text: 'd', label: 'd', description: 'Build and open macOS', command: launchCommand({ ...target, skipBuild: false }) },
      { text: 'D', label: 'shift+d', description: 'Open macOS without building', command: launchCommand({ ...target, skipBuild: true }) },
    ])
  })
})

describe('the preload', () => {
  const preload = resolve(import.meta.dir, '../src/preload.ts')

  test('finds the CLI the keys run next to it', () => {
    expect(existsSync(resolve(preload, '../cli.ts'))).toBe(true)
  })

  test("removes start's variables from its own environment, so the processes the dev server starts don't get them", async () => {
    const result = await runCapture(
      [process.execPath, '--preload', preload, '-e', `console.log(JSON.stringify([process.env.${START_ROOT_VARIABLE}, process.env.${START_PORT_VARIABLE}]))`],
      { cwd: import.meta.dir, env: { ...process.env, [START_ROOT_VARIABLE]: '/app', [START_PORT_VARIABLE]: '8081' } },
    )
    expect(result.stderr).toBe('')
    expect(JSON.parse(result.stdout)).toEqual([null, null])
  })

  test('leaves the keyboard and the help alone without a terminal', async () => {
    // The test's stdin is not a terminal, like the build worker's: the keys must not be installed there. The only wrapper
    // around console.log is the one that names the platform in the app's console lines.
    const result = await runCapture(
      [process.execPath, '--preload', preload, '-e', `console.log(JSON.stringify([Object.hasOwn(process.stdin, 'emit'), console.log.name]))`],
      { cwd: import.meta.dir, env: { ...process.env, [START_ROOT_VARIABLE]: '/app', [START_PORT_VARIABLE]: '8081' } },
    )
    expect(result.stderr).toBe('')
    expect(JSON.parse(result.stdout)).toEqual([false, 'labelledLog'])
  })
})
