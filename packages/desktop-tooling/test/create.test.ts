import { describe, expect, test } from 'bun:test'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { packageSpecFor, shellPath } from '../src/create'
import { runCapture } from '../src/run'

describe('packageSpecFor', () => {
  const cwd = join(tmpdir(), 'projects', 'here')

  test('makes a relative tarball or folder path absolute, with or without file:', () => {
    const cases: [string, string][] = [
      ['x.tgz', 'x.tgz'],
      ['dist/x.tar.gz', 'dist/x.tar.gz'],
      ['./x.tgz', 'x.tgz'],
      ['../dist/x.tgz', '../dist/x.tgz'],
      ['./checkout', 'checkout'],
      ['..', '..'],
      ['file:x.tgz', 'x.tgz'],
      ['file:./x.tgz', 'x.tgz'],
      ['file:../x.tgz', '../x.tgz'],
      ['file:dist/folder', 'dist/folder'],
    ]
    for (const [spec, path] of cases) expect({ spec: spec, result: packageSpecFor(spec, cwd) }).toEqual({ spec: spec, result: resolve(cwd, path) })
    expect(packageSpecFor('..\\dist\\x.tgz', cwd)).toBe(resolve(cwd, '..\\dist\\x.tgz'))
  })

  test('leaves versions, ranges, tags, URLs, repositories and absolute paths as given', () => {
    const specs = [
      '0.0.12', '^0.0.12', 'beta', 'https://example.com/x.tgz', 'github:owner/repo', 'dist/folder',
      '/tmp/x.tgz', 'C:\\dist\\x.tgz', 'file:/tmp/x.tgz', 'file:///tmp/x.tgz', 'file:C:\\dist\\x.tgz', 'file:C:/dist/x.tgz',
    ]
    for (const spec of specs) expect(packageSpecFor(spec, cwd)).toBe(spec)
  })
})

test('shellPath quotes a path only when a shell would split or expand it', () => {
  expect(shellPath('apps/My-App_2.0', 'darwin')).toBe('apps/My-App_2.0')
  expect(shellPath('My Apps/Rel', 'darwin')).toBe('"My Apps/Rel"')
  expect(shellPath('a$b"c`d\\e', 'darwin')).toBe('"a\\$b\\"c\\`d\\\\e"')
  expect(shellPath('C:\\apps\\Rel', 'win32')).toBe('C:\\apps\\Rel')
  expect(shellPath('My Apps\\Rel', 'win32')).toBe('"My Apps\\Rel"')
})

describe('runCreateCommand', () => {
  // In a child process, so what reaches the terminal is seen however it gets there.
  const output = async (options: { verbose: boolean; quiet?: boolean }, exitCode = 0) => {
    const script = `
      const { runCreateCommand } = await import(${JSON.stringify(resolve(import.meta.dir, '../src/create.ts'))})
      const command = [process.execPath, '-e', 'console.log("from the tool"); process.exit(${exitCode})']
      await runCreateCommand(command, { cwd: process.cwd(), ...${JSON.stringify(options)} }).catch((error) => console.log(error.name))
    `
    const { stdout, stderr } = await runCapture([process.execPath, '-e', script], { cwd: import.meta.dir })
    return stdout + stderr
  }

  test('shows a command as it runs, and names it with verbose', async () => {
    expect(await output({ verbose: false })).toBe('from the tool\n')
    const verbose = await output({ verbose: true, quiet: true })
    expect(verbose).toStartWith('$ ')
    expect(verbose).toEndWith('\nfrom the tool\n')
  })

  test('shows a quiet command only when it fails', async () => {
    expect(await output({ verbose: false, quiet: true })).toBe('')
    const failed = await output({ verbose: false, quiet: true }, 3)
    expect(failed).toContain('from the tool')
    expect(failed).toContain('CommandFailedError')
  })
})
