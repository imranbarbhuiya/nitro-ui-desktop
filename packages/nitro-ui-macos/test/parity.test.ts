import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { packageDirectory } from '#tooling/packageDirectory'
import { specMembers } from '../../desktop-tooling/test/specMembers'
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

    const specKeys = TRACKED_PACKAGES.flatMap((name) => specMembers(packageDirectory(name, [packageRoot()])).map((member) => `${name}::${member}`))
    expect(specKeys.length).toBeGreaterThan(200)
    expect(specKeys.filter((key) => parsed.entries.has(key) === false)).toEqual([])
    const specSet = new Set(specKeys)
    expect([...parsed.entries.keys()].filter((key) => specSet.has(key) === false)).toEqual([])
  })
})
