import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseSync } from 'rolldown/utils'
import { handWrittenClasses } from '../src/implementations'
import { rewriteSpecForWindows } from '../src/specRewrite'

const desktop = resolve(import.meta.dir, '../../nitro-ui-desktop')

test('desktop PARITY.md lists every spec member once and identifies the Windows stubs', () => {
  const expected: string[] = []
  const implemented = new Set<string>()
  const native = handWrittenClasses('NitroDesktop')
  for (const fileName of new Bun.Glob('**/*.nitro.ts').scanSync({ cwd: join(desktop, 'src'), absolute: true })) {
    const source = readFileSync(fileName, 'utf8')
    const { classes } = rewriteSpecForWindows(source, { fileName, cxxLibName: 'NitroDesktop' })
    for (const statement of parseSync(fileName, source).program.body) {
      const decl = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement
      if (decl?.type !== 'ClassDeclaration' || decl.id === null) continue
      const spec = decl.id.name
      const implementation = classes.find((entry) => entry.name === spec)?.implementation
      if (!implementation) throw new Error(`No Windows binding for ${spec}.`)
      if (native.has(implementation)) implemented.add(spec)

      for (const member of decl.body.body) {
        if (member.type !== 'MethodDefinition' && member.type !== 'PropertyDefinition') continue
        const key = member.key
        const name = key.type === 'Identifier' ? key.name : key.type === 'Literal' ? String(key.value) : undefined
        if (!name) throw new Error(`Cannot read a member name in ${spec}.`)
        const suffix = member.type === 'MethodDefinition' && member.kind !== 'constructor' ? '()' : ''
        expected.push(`${spec}::${member.static ? 'static ' : ''}${name}${suffix}`)
      }
    }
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
