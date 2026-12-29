import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseSync } from 'rolldown/utils'

/** The `.nitro.ts` files under a package's `src/`. */
export function specFiles(packageDirectory: string): string[] {
  return [...new Bun.Glob('**/*.nitro.ts').scanSync({ cwd: join(packageDirectory, 'src'), absolute: true })].sort()
}

/** `Spec::member` for every member of every spec class in a package, as PARITY.md spells them. */
export function specMembers(packageDirectory: string): string[] {
  const members: string[] = []
  for (const file of specFiles(packageDirectory)) {
    for (const statement of parseSync(file, readFileSync(file, 'utf8')).program.body) {
      const decl = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement
      if (decl?.type !== 'ClassDeclaration' || decl.id === null) continue
      for (const member of decl.body.body) {
        if (member.type !== 'MethodDefinition' && member.type !== 'PropertyDefinition') continue
        const key = member.key
        const name = key.type === 'Identifier' ? key.name : key.type === 'Literal' ? String(key.value) : undefined
        if (name === undefined) throw new Error(`Cannot read a member name of ${decl.id.name} in ${file}.`)
        const suffix = member.type === 'MethodDefinition' && member.kind !== 'constructor' ? '()' : ''
        members.push(`${decl.id.name}::${member.static ? 'static ' : ''}${name}${suffix}`)
      }
    }
  }
  return members
}
