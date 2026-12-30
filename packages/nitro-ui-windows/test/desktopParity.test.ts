import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { specFiles, specMembers } from '../../desktop-tooling/test/specMembers'
import { handWrittenClasses } from '../src/implementations'
import { rewriteSpecForWindows } from '../src/specRewrite'

const desktop = resolve(import.meta.dir, '../../nitro-ui-desktop')

test('desktop PARITY.md lists every spec member once and identifies the Windows stubs', () => {
  const expected = specMembers(desktop)
  const bindings = new Map<string, string | undefined>()
  for (const fileName of specFiles(desktop)) {
    const { classes } = rewriteSpecForWindows(readFileSync(fileName, 'utf8'), { fileName, cxxLibName: 'NitroDesktop' })
    for (const entry of classes) bindings.set(entry.name, entry.implementation)
  }
  const native = handWrittenClasses('NitroDesktop')
  const implemented = new Set<string>()
  for (const spec of new Set(expected.map((member) => member.slice(0, member.indexOf('::'))))) {
    const implementation = bindings.get(spec)
    if (!implementation) throw new Error(`No Windows binding for ${spec}.`)
    if (native.has(implementation)) implemented.add(spec)
  }

  const documented: string[] = []
  const markdown = readFileSync(join(desktop, 'PARITY.md'), 'utf8')
  for (const line of markdown.split(/\r?\n/)) {
    if (!line.startsWith('| `')) continue
    const [spec = '', members = '', macOS, windows = ''] = line
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim().replaceAll('`', ''))
    expect(macOS, line).toBe('works')
    if (implemented.has(spec)) {
      expect(['works', 'Windows equivalent', 'partial', 'unsupported'], line).toContain(windows)
    } else {
      expect(windows, line).toBe('stub')
    }
    for (const member of members.split(', ')) documented.push(`${spec}::${member}`)
  }
  expect(expected.length).toBeGreaterThan(0)
  expect(documented.sort()).toEqual(expected.sort())
})
