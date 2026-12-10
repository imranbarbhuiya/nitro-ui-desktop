import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { notMacOS } from './macosOnly'

const packageRoot = resolve(import.meta.dir, '..')
const docsRoot = join(packageRoot, 'docs')
const desktopSrc = resolve(packageRoot, '../nitro-ui-desktop/src')

const docFiles = Array.from(new Bun.Glob('**/*.md').scanSync({ cwd: docsRoot })).sort()
const docs = new Map(docFiles.map((file) => [file, readFileSync(join(docsRoot, file), 'utf8')]))

/** Lines outside fenced code blocks, with their line numbers. */
function proseLines(markdown: string): { line: string; number: number }[] {
  const lines: { line: string; number: number }[] = []
  let inFence = false
  markdown.split('\n').forEach((line, index) => {
    if (/^\s*```/.test(line)) {
      inFence = !inFence
      return
    }
    if (!inFence) lines.push({ line: line, number: index + 1 })
  })
  return lines
}

/** Contents of fenced `ts` and `tsx` code blocks. */
function codeBlocks(markdown: string): string[] {
  const blocks: string[] = []
  const pattern = /^```(?:ts|tsx)\n([\s\S]*?)^```$/gm
  for (const match of markdown.matchAll(pattern)) blocks.push(match[1] ?? '')
  return blocks
}

/** GitHub heading anchors for a markdown file, including `-1` suffixes for repeated headings. */
function headingAnchors(markdown: string): Set<string> {
  const anchors = new Set<string>()
  const counts = new Map<string, number>()
  for (const { line } of proseLines(markdown)) {
    const match = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line)
    if (match === null) continue
    const text = (match[1] ?? '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*_]/g, '')
    const base = text
      .toLowerCase()
      .replace(/[^\p{L}\p{N} _-]/gu, '')
      .replace(/ /g, '-')
    const seen = counts.get(base) ?? 0
    counts.set(base, seen + 1)
    anchors.add(seen === 0 ? base : `${base}-${seen}`)
  }
  return anchors
}

interface Declaration {
  fields?: string[]
  literals?: string[]
}

/** Top-level property names of an object type body. */
function fieldNames(body: string): string[] {
  const names: string[] = []
  let depth = 0
  for (const line of body.split('\n')) {
    if (depth === 0) {
      const match = /^\s*(?:readonly\s+)?([A-Za-z_$][\w$]*)\??\s*:/.exec(line)
      if (match?.[1] !== undefined) names.push(match[1])
    }
    for (const char of line) {
      if (char === '{' || char === '(' || char === '[') depth += 1
      if (char === '}' || char === ')' || char === ']') depth -= 1
    }
  }
  return names.sort()
}

/** Object and string-union type declarations in TypeScript source or a docs code block. */
function declarations(source: string): Map<string, Declaration> {
  const result = new Map<string, Declaration>()
  const pattern = /^(?:export\s+)?(?:interface\s+(\w+)(?:<[^>\n]*>)?(?:\s+extends\s+[^{\n]+)?\s*\{|type\s+(\w+)(?:<[^>\n]*>)?\s*=)/gm
  for (const match of source.matchAll(pattern)) {
    const name = match[1] ?? match[2]
    if (name === undefined) continue
    let index = (match.index ?? 0) + match[0].length
    if (match[2] !== undefined) {
      while (/\s/.test(source[index] ?? '')) index += 1
      if (source[index] !== '{') {
        const rest = source.slice(index)
        const end = rest.search(/\n\s*\n|\n(?=\S)(?![ \t]*\|)/)
        const text = end === -1 ? rest : rest.slice(0, end)
        if (/^[\s|]*'[^']*'(?:\s*\|\s*'[^']*')*\s*$/.test(text)) {
          result.set(name, { literals: Array.from(text.matchAll(/'([^']*)'/g), (m) => m[1] ?? '').sort() })
        }
        continue
      }
      index += 1
    }
    let depth = 1
    const start = index
    while (depth > 0 && index < source.length) {
      if (source[index] === '{') depth += 1
      if (source[index] === '}') depth -= 1
      index += 1
    }
    result.set(name, { fields: fieldNames(source.slice(start, index - 1)) })
  }
  return result
}

/** Public member names of `class Name {` and `const Name = {` (source) or `const Name: {` (docs) bodies. */
function apiMembers(source: string): Map<string, string[]> {
  const result = new Map<string, string[]>()
  const pattern = /^(?:export\s+)?(?:class\s+(\w+)[^{\n]*\{|const\s+(\w+)\s*(?::|=)\s*\{)/gm
  for (const match of source.matchAll(pattern)) {
    const name = match[1] ?? match[2]
    if (name === undefined) continue
    let index = (match.index ?? 0) + match[0].length
    let depth = 1
    const start = index
    while (depth > 0 && index < source.length) {
      if (source[index] === '{') depth += 1
      if (source[index] === '}') depth -= 1
      index += 1
    }
    const members = new Set<string>()
    let lineDepth = 0
    let internal = false
    for (const line of source.slice(start, index - 1).split('\n')) {
      if (lineDepth === 0) {
        if (line.includes('@internal')) internal = true
        const member = /^\s*(?:(?:get|set|static|readonly|public|async)\s+)*([A-Za-z_$][\w$]*)\s*\??\s*[(:]/.exec(line)
        const name = member?.[1]
        if (name !== undefined && !/^\s*(?:private|protected)\b/.test(line) && name !== 'constructor') {
          if (!internal) members.add(name)
          internal = false
        }
      }
      for (const char of line) {
        if (char === '{' || char === '(' || char === '[') lineDepth += 1
        if (char === '}' || char === ')' || char === ']') lineDepth -= 1
      }
    }
    result.set(name, Array.from(members).sort())
  }
  return result
}

function sourceFiles(directory: string): string[] {
  return Array.from(new Bun.Glob('**/*.{ts,tsx}').scanSync({ cwd: directory }))
    .filter((file) => !file.endsWith('.nitro.ts'))
    .map((file) => join(directory, file))
}

/** Names exported from a TypeScript entry file's `export { ... }` and `export type { ... }` lists. */
function exportedNames(entry: string): string[] {
  const source = readFileSync(entry, 'utf8')
  const names: string[] = []
  for (const match of source.matchAll(/export\s+(?:type\s+)?\{([^}]*)\}/g)) {
    for (const part of (match[1] ?? '').split(',')) {
      const name = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/).pop()?.trim()
      if (name !== undefined && name !== '') names.push(name)
    }
  }
  return names
}

describe('shipped docs', () => {
  test.skipIf(notMacOS)('docs folder has the expected pages', () => {
    expect(docFiles).toContain('getting-started.md')
    expect(docFiles).toContain('desktop-apis/index.md')
    expect(docFiles).toContain('controls/index.md')
    expect(docFiles.length).toBeGreaterThan(30)
  })

  test('every page starts with a title and a one-sentence description', () => {
    const problems: string[] = []
    for (const [file, markdown] of docs) {
      const lines = markdown.split('\n')
      const [title, blank, description, after] = lines
      if (title?.startsWith('# ') !== true) problems.push(`${file}: first line must be "# Title"`)
      if (blank !== '') problems.push(`${file}: line 2 must be blank`)
      if (description === undefined || /^\s*$|^(#|```|\||>|- |\* |\d+\. |<)/.test(description) || !description.endsWith('.')) {
        problems.push(`${file}: line 3 must be a plain description sentence ending in "."`)
      }
      if (after !== '') problems.push(`${file}: the description must be a single line followed by a blank line`)
      if (markdown.startsWith('---')) problems.push(`${file}: must not have frontmatter`)
    }
    expect(problems).toEqual([])
  })

  test('relative links and anchors resolve inside the package', () => {
    const anchorsByFile = new Map(Array.from(docs, ([file, markdown]) => [file, headingAnchors(markdown)]))
    const problems: string[] = []
    for (const [file, markdown] of docs) {
      for (const { line, number } of proseLines(markdown)) {
        const withoutCode = line.replace(/`[^`]*`/g, (code) => (code.includes('](') ? '' : code))
        for (const match of withoutCode.matchAll(/\[(?:[^\]]|\][^(])*?\]\(([^)\s]+)\)/g)) {
          const target = match[1] ?? ''
          if (/^[a-z]+:/i.test(target)) continue
          const [path = '', anchor] = target.split('#')
          const resolved = path === '' ? join(docsRoot, file) : resolve(dirname(join(docsRoot, file)), path)
          const where = `${file}:${number} -> ${target}`
          if (!resolved.startsWith(packageRoot + sep)) {
            problems.push(`${where}: points outside the package`)
            continue
          }
          if (!existsSync(resolved)) {
            problems.push(`${where}: file not found`)
            continue
          }
          if (anchor === undefined) continue
          const targetDoc = relative(docsRoot, resolved)
          const anchors = anchorsByFile.get(targetDoc) ?? headingAnchors(readFileSync(resolved, 'utf8'))
          if (!anchors.has(anchor)) problems.push(`${where}: no heading with anchor #${anchor}`)
        }
      }
    }
    expect(problems).toEqual([])
  })

  test('every page except getting-started is linked from another page', () => {
    const linked = new Set<string>()
    for (const [file, markdown] of docs) {
      for (const match of markdown.matchAll(/\]\(([^)#\s]+\.md)(?:#[^)]*)?\)/g)) {
        const target = relative(docsRoot, resolve(dirname(join(docsRoot, file)), match[1] ?? ''))
        if (target !== file) linked.add(target)
      }
    }
    const orphans = docFiles.filter((file) => file !== 'getting-started.md' && !linked.has(file))
    expect(orphans).toEqual([])
  })

  test('every public export of nitro-ui-desktop and nitro-ui-macos is documented', () => {
    const allDocs = Array.from(docs.values()).join('\n')
    const exports = [
      ...exportedNames(join(desktopSrc, 'index.ts')),
      ...exportedNames(join(packageRoot, 'src/index.ts')),
    ]
    expect(exports.length).toBeGreaterThan(80)
    const missing = exports.filter((name) => !new RegExp(`\\b${name}\\b`).test(allDocs))
    expect(missing).toEqual([])
  })

  test('documented types match the source', () => {
    const source = new Map<string, Declaration>()
    for (const file of [...sourceFiles(desktopSrc), join(packageRoot, 'src/Platform.ts')]) {
      for (const [name, declaration] of declarations(readFileSync(file, 'utf8'))) source.set(name, declaration)
    }

    const documented = new Map<string, Declaration[]>()
    for (const markdown of docs.values()) {
      for (const block of codeBlocks(markdown)) {
        for (const [name, declaration] of declarations(block)) {
          documented.set(name, [...(documented.get(name) ?? []), declaration])
        }
      }
    }

    const problems: string[] = []
    for (const [name, copies] of documented) {
      const expected = source.get(name)
      if (expected === undefined) continue
      for (const copy of copies) {
        if (expected.fields !== undefined && JSON.stringify(copy.fields) !== JSON.stringify(expected.fields)) {
          problems.push(`${name}: docs list fields ${JSON.stringify(copy.fields)}, source has ${JSON.stringify(expected.fields)}`)
        }
        if (expected.literals !== undefined && JSON.stringify(copy.literals) !== JSON.stringify(expected.literals)) {
          problems.push(`${name}: docs list ${JSON.stringify(copy.literals)}, source has ${JSON.stringify(expected.literals)}`)
        }
      }
    }

    const exported = new Set([
      ...exportedNames(join(desktopSrc, 'index.ts')),
      ...exportedNames(join(packageRoot, 'src/index.ts')),
    ])
    const undocumented = Array.from(exported).filter((name) => source.has(name) && !documented.has(name))

    expect(problems).toEqual([])
    expect(undocumented).toEqual([])
  })

  test('documented classes and API objects list the same members as the source', () => {
    const source = new Map<string, string[]>()
    for (const file of sourceFiles(desktopSrc)) {
      for (const [name, members] of apiMembers(readFileSync(file, 'utf8'))) source.set(name, members)
    }
    const exported = new Set(exportedNames(join(desktopSrc, 'index.ts')))
    const documented = new Map<string, string[]>()
    for (const markdown of docs.values()) {
      for (const block of codeBlocks(markdown)) {
        for (const [name, members] of apiMembers(block)) {
          if (exported.has(name)) documented.set(name, members)
        }
      }
    }

    const problems: string[] = []
    for (const [name, members] of source) {
      if (!exported.has(name) || members.length === 0) continue
      const copy = documented.get(name)
      if (copy === undefined) problems.push(`${name}: no members block in the docs`)
      else if (JSON.stringify(copy) !== JSON.stringify(members)) {
        problems.push(`${name}: docs list ${JSON.stringify(copy)}, source has ${JSON.stringify(members)}`)
      }
    }
    expect(problems).toEqual([])
  })
})
