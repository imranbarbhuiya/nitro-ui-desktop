import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseSync } from 'rolldown/utils'
import { packageDirectory } from '#tooling/packageDirectory'
import { packageRoot } from '../src/packageDirectory'

const VALID_STATUSES = new Set(['works', 'Mac equivalent', 'no-op by design', 'missing'])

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

interface SpecMemberEntry {
  packageName: string
  specName: string
  member: string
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
    const st = statSync(full)
    if (st.isDirectory()) {
      out.push(...walkNitroSpecs(full))
    } else if (entry.endsWith('.nitro.ts')) {
      out.push(full)
    }
  }
  return out.sort()
}

function extractSpecMembersFromPackages(): SpecMemberEntry[] {
  const results: SpecMemberEntry[] = []
  for (const packageName of TRACKED_PACKAGES) {
    const specFiles = walkNitroSpecs(join(packageDirectory(packageName, [packageRoot()]), 'src'))
    for (const file of specFiles) {
      const source = readFileSync(file, 'utf8')
      const parsed = parseSync(file, source)
      for (const statement of parsed.program.body) {
        const decl = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement
        if (decl === null || decl === undefined || decl.type !== 'ClassDeclaration' || decl.id === null) {
          continue
        }
        const specName = decl.id.name
        for (const member of decl.body.body) {
          if (member.type !== 'MethodDefinition' && member.type !== 'PropertyDefinition') {
            continue
          }
          const key = member.key
          const rawName = key.type === 'Identifier' ? key.name : key.type === 'Literal' ? String(key.value) : undefined
          if (rawName === undefined) continue
          const prefix = member.static ? 'static ' : ''
          const suffix = member.type === 'MethodDefinition' && member.kind !== 'constructor' ? '()' : ''
          results.push({
            packageName: packageName,
            specName: specName,
            member: `${prefix}${rawName}${suffix}`,
          })
        }
      }
    }
  }
  return results
}

function parseParityMarkdown(markdown: string): {
  entries: Map<string, string>
  invalidStatuses: string[]
  duplicateKeys: string[]
  sections: Set<string>
} {
  const entries = new Map<string, string>()
  const invalidStatuses: string[] = []
  const duplicateKeys: string[] = []
  const sections = new Set<string>()
  let currentPackage = ''

  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = rawLine.trim()
    const headingMatch = /^##\s+(\S+)$/.exec(line)
    if (headingMatch !== null) {
      currentPackage = headingMatch[1] ?? ''
      sections.add(currentPackage)
      continue
    }
    if (currentPackage === '' || currentPackage === 'nitro-ui-runtime') continue
    if (line.startsWith('|') === false) continue

    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim())
    if (cells.length < 4) continue
    const specCell = cells[0] ?? ''
    const memberCell = cells[1] ?? ''
    const statusCell = cells[2] ?? ''
    if (specCell === 'Spec' || specCell.startsWith('---')) continue

    const unwrap = (value: string): string => value.replace(/^`/, '').replace(/`$/, '')
    const specName = unwrap(specCell)
    const member = unwrap(memberCell)
    const status = unwrap(statusCell)
    const key = `${currentPackage}::${specName}::${member}`

    if (entries.has(key)) {
      duplicateKeys.push(key)
    }
    if (VALID_STATUSES.has(status) === false) {
      invalidStatuses.push(`${key} -> "${status}"`)
    }
    entries.set(key, status)
  }

  return {
    entries: entries,
    invalidStatuses: invalidStatuses,
    duplicateKeys: duplicateKeys,
    sections: sections,
  }
}

describe('PARITY.md drift check', () => {
  test('every spec member in NitroUI 0.8.0 packages has an exact valid entry in PARITY.md', () => {
    const parityPath = resolve(import.meta.dir, '../PARITY.md')
    const parityText = readFileSync(parityPath, 'utf8')

    const parsed = parseParityMarkdown(parityText)
    for (const pkg of TRACKED_PACKAGES) {
      expect(parsed.sections.has(pkg)).toBe(true)
    }
    expect(parsed.invalidStatuses).toEqual([])
    expect(parsed.duplicateKeys).toEqual([])

    const specMembers = extractSpecMembersFromPackages()
    expect(specMembers.length).toBeGreaterThan(200)

    const specKeys = new Set<string>()
    const missingFromDoc: string[] = []
    for (const item of specMembers) {
      const key = `${item.packageName}::${item.specName}::${item.member}`
      specKeys.add(key)
      if (parsed.entries.has(key) === false) {
        missingFromDoc.push(key)
      }
    }

    const staleInDoc: string[] = []
    for (const key of parsed.entries.keys()) {
      if (specKeys.has(key) === false) {
        staleInDoc.push(key)
      }
    }

    expect(missingFromDoc).toEqual([])
    expect(staleInDoc).toEqual([])
  })
})
