import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseSync } from 'rolldown/utils'
import { packageDirectory } from '#tooling/packageDirectory'
import { UPSTREAM_IMPLEMENTATIONS, WINDOWS_IMPLEMENTATIONS } from '../src/implementations'
import { packageRoot } from '../src/packageDirectory'

const STATUSES = ['works', 'Windows equivalent', 'no-op by design'] as const

const TRACKED_PACKAGES = [
  'nitro-ui-core',
  'nitro-links',
  'nitro-ui-runtime',
  'nitro-networking',
  'nitro-ui-dev',
  'nitro-ui-glass',
  'nitro-ui-navigation',
  'nitro-ui-renderer',
  'nitro-ui-swiftui',
  'nitro-ui-widgets',
] as const

interface Row {
  key: string
  specName: string
  status: string
  notes: string
}

function walkNitroSpecs(dir: string): string[] {
  const out: string[] = []
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return out
  }
  for (const entry of entries) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      out.push(...walkNitroSpecs(full))
    } else if (entry.endsWith('.nitro.ts')) {
      out.push(full)
    }
  }
  return out.sort()
}

/** `package::Spec::member` for every member of every spec class, as PARITY.md spells them. */
function specMemberKeys(): string[] {
  const keys: string[] = []
  for (const packageName of TRACKED_PACKAGES) {
    for (const file of walkNitroSpecs(join(packageDirectory(packageName, [packageRoot()]), 'src'))) {
      const parsed = parseSync(file, readFileSync(file, 'utf8'))
      for (const statement of parsed.program.body) {
        const decl = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement
        if (decl === null || decl === undefined || decl.type !== 'ClassDeclaration' || decl.id === null) {
          continue
        }
        for (const member of decl.body.body) {
          if (member.type !== 'MethodDefinition' && member.type !== 'PropertyDefinition') {
            continue
          }
          const key = member.key
          const name = key.type === 'Identifier' ? key.name : key.type === 'Literal' ? String(key.value) : undefined
          if (name === undefined) continue
          const prefix = member.static ? 'static ' : ''
          const suffix = member.type === 'MethodDefinition' && member.kind !== 'constructor' ? '()' : ''
          keys.push(`${packageName}::${decl.id.name}::${prefix}${name}${suffix}`)
        }
      }
    }
  }
  return keys
}

/**
 * `package::Spec` -> the implementation class names its platform decorators give (`className: 'HybridFonts'`), for
 * every spec class the app constructs. Classes without one (View, GestureRecognizer) come from factories.
 */
function specImplementationClasses(): Map<string, Set<string>> {
  const classes = new Map<string, Set<string>>()
  for (const packageName of TRACKED_PACKAGES) {
    for (const file of walkNitroSpecs(join(packageDirectory(packageName, [packageRoot()]), 'src'))) {
      const source = readFileSync(file, 'utf8')
      const parsed = parseSync(file, source)
      let previousEnd = 0
      for (const statement of parsed.program.body) {
        const decl = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement
        if (decl !== null && decl !== undefined && decl.type === 'ClassDeclaration' && decl.id !== null) {
          // The decorators sit between the previous statement and the class name.
          const before = source.slice(previousEnd, decl.id.start)
          const names = new Set([...before.matchAll(/className:\s*['"](\w+)['"]/g)].map((match) => match[1] ?? ''))
          if (names.size > 0) {
            classes.set(`${packageName}::${decl.id.name}`, names)
          }
        }
        previousEnd = statement.end
      }
    }
  }
  return classes
}

/** Every file under `dir` whose name ends with one of `extensions`. */
function walkFiles(dir: string, extensions: readonly string[]): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      out.push(...walkFiles(full, extensions))
    } else if (extensions.some((extension) => entry.endsWith(extension))) {
      out.push(full)
    }
  }
  return out
}

/**
 * The spec classes Windows implements: the classes listed in implementations.ts, and every class in native/ built on a
 * spec or its generated stub (`: public HybridContainerViewStub`), such as the views `Application.createView` makes.
 */
function implementedSpecs(): Set<string> {
  const specs = new Set([...Object.values(WINDOWS_IMPLEMENTATIONS).flat(), ...UPSTREAM_IMPLEMENTATIONS].map((name) => name.replace(/^Hybrid/, '')))
  for (const file of walkFiles(resolve(import.meta.dir, '../native'), ['.hpp', '.h', '.cpp'])) {
    for (const match of readFileSync(file, 'utf8').matchAll(/public\s+(?:virtual\s+)?Hybrid(\w+?)(?:Stub|Spec)\b/g)) {
      specs.add(match[1] ?? '')
    }
  }
  return specs
}

/** The `works` rows of spec classes with an implementation class (constructed by name) that Windows does not implement. */
function unbackedWorksRows(rows: readonly Row[], classes: ReadonlyMap<string, ReadonlySet<string>>, implemented: ReadonlySet<string>): string[] {
  return rows
    .filter((row) => row.status === 'works' && implemented.has(row.specName) === false)
    .filter((row) => classes.has(row.key.split('::').slice(0, 2).join('::')))
    .map((row) => row.key)
}

function parseParity(markdown: string): { rows: Row[]; sections: Set<string>; totals: string | undefined } {
  const rows: Row[] = []
  const sections = new Set<string>()
  let totals: string | undefined
  let currentPackage = ''
  const unwrap = (value: string): string => value.replace(/^`/, '').replace(/`$/, '')

  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line.startsWith('Totals:')) {
      totals = line
      continue
    }
    const heading = /^##\s+(\S+)$/.exec(line)
    if (heading !== null) {
      currentPackage = heading[1] ?? ''
      sections.add(currentPackage)
      continue
    }
    if (currentPackage === '' || line.startsWith('|') === false) continue
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim())
    if (cells.length < 4) continue
    const [specCell = '', memberCell = '', statusCell = '', notes = ''] = cells
    if (specCell === 'Spec' || specCell.startsWith('---')) continue
    const specName = unwrap(specCell)
    rows.push({ key: `${currentPackage}::${specName}::${unwrap(memberCell)}`, specName, status: unwrap(statusCell), notes })
  }
  return { rows, sections, totals }
}

describe('PARITY.md drift check', () => {
  const parity = parseParity(readFileSync(resolve(import.meta.dir, '../PARITY.md'), 'utf8'))

  test('lists every spec member in NitroUI 0.8.0 exactly once, with a valid status', () => {
    for (const pkg of TRACKED_PACKAGES) {
      expect(parity.sections.has(pkg)).toBe(true)
    }
    const statuses: readonly string[] = STATUSES
    expect(parity.rows.filter((row) => statuses.includes(row.status) === false).map((row) => `${row.key} -> ${row.status}`)).toEqual([])

    const seen = new Set<string>()
    const duplicates = parity.rows.filter((row) => seen.has(row.key) || (seen.add(row.key), false)).map((row) => row.key)
    expect(duplicates).toEqual([])

    const specKeys = specMemberKeys()
    expect(specKeys.length).toBeGreaterThan(200)
    const specSet = new Set(specKeys)
    expect(specKeys.filter((key) => seen.has(key) === false)).toEqual([])
    expect([...seen].filter((key) => specSet.has(key) === false)).toEqual([])
  })

  test('the totals line matches the rows', () => {
    const counts = STATUSES.map((status) => `${parity.rows.filter((row) => row.status === status).length} \`${status}\``)
    expect(parity.totals).toBe(`Totals: ${counts.join(', ')}.`)
  })

  test('a works row is for a class Windows implements', () => {
    const implemented = implementedSpecs()
    const classes = specImplementationClasses()
    expect(classes.get('nitro-ui-renderer::Fonts')).toEqual(new Set(['HybridFonts']))
    expect(implemented.has('ContainerView')).toBe(true)
    expect(unbackedWorksRows(parity.rows, classes, implemented)).toEqual([])
    // A class whose implementation is a generated stub cannot have a `works` row.
    const stubbed: Row = { key: 'nitro-ui-renderer::Fonts::static registerFont()', specName: 'Fonts', status: 'works', notes: '' }
    const withoutFonts = new Set([...implemented].filter((name) => name !== 'Fonts'))
    expect(unbackedWorksRows([stubbed], classes, withoutFonts)).toEqual([stubbed.key])
  })

  test('no class with a Windows implementation keeps a generated-stub row', () => {
    const implemented = new Set(Object.values(WINDOWS_IMPLEMENTATIONS).flatMap((classes) => classes.map((name) => name.replace(/^Hybrid/, ''))))
    const stale = parity.rows.filter((row) => implemented.has(row.specName) && row.notes.startsWith('Generated stub')).map((row) => row.key)
    expect(stale).toEqual([])
  })
})
