import { describe, expect, test } from 'bun:test'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { runCapture } from '#tooling/run'
import { initMacOS } from '../src/init'
import { notMacOS } from './macosOnly'

const binPath = resolve(import.meta.dir, '../src/bin.js')
const templateSkillPath = resolve(import.meta.dir, '../templates/agents/skills/nitro-ui-macos/SKILL.md')
const installedSkillRel = '.agents/skills/nitro-ui-macos/SKILL.md'

describe('agent skill and AGENTS.md installation', () => {
  test('shipped SKILL.md template has name, description frontmatter, and guide references', async () => {
    const content = await readFile(templateSkillPath, 'utf8')
    const frontmatterMatch = /^---\n([\s\S]*?)\n---\n/.exec(content)
    expect(frontmatterMatch).not.toBeNull()
    const frontmatter = frontmatterMatch?.[1] ?? ''
    expect(frontmatter).toMatch(/^name:\s*nitro-ui-macos$/m)
    expect(frontmatter).toMatch(/^description:\s*\S+/m)
    expect(content).toContain('node_modules/nitro-ui-macos/docs/getting-started.md')
    expect(content).toContain('node_modules/nitro-ui-macos/docs/macos-only-code.md')
    expect(content).toContain('node_modules/nitro-ui-macos/docs/cli.md')
    expect(content).toContain('node_modules/nitro-ui-macos/docs/configuration.md')
    expect(content).toContain('node_modules/nitro-ui-macos/docs/desktop-apis/index.md')
    expect(content).toContain('node_modules/nitro-ui-macos/docs/controls/index.md')
    expect(content).toContain('node_modules/nitro-ui-macos/docs/native-modules.md')
    expect(content).toContain('node_modules/nitro-ui-macos/docs/building-and-distributing.md')
    expect(content).toContain('node_modules/nitro-ui-macos/docs/troubleshooting.md')
  })

  test('init creates SKILL.md and AGENTS.md when missing, and is idempotent on re-run', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nitro-macos-agents-fresh-'))
    try {
      await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'fresh-app' }))
      const templateContents = await readFile(templateSkillPath, 'utf8')

      const first = await initMacOS({ root: dir, quiet: true })
      expect(first.created).toContain(installedSkillRel)
      expect(first.created).toContain('AGENTS.md')

      const installedSkill = await readFile(join(dir, installedSkillRel), 'utf8')
      expect(installedSkill).toBe(templateContents)

      const agentsAfterFirst = await readFile(join(dir, 'AGENTS.md'), 'utf8')
      expect(agentsAfterFirst).toContain('# NitroUI app')
      expect(agentsAfterFirst).toContain('## macOS')
      expect(agentsAfterFirst).toContain(installedSkillRel)

      const second = await initMacOS({ root: dir, quiet: true })
      expect(second.created).toEqual([])
      expect(second.skipped).toContain(installedSkillRel)

      const agentsAfterSecond = await readFile(join(dir, 'AGENTS.md'), 'utf8')
      expect(agentsAfterSecond).toBe(agentsAfterFirst)
      expect(agentsAfterSecond.match(/^## macOS$/gm)).toHaveLength(1)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('init appends macOS section to existing AGENTS.md once without touching upstream content', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nitro-macos-agents-append-'))
    try {
      await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'existing-app' }))
      const upstreamSkillDir = join(dir, '.agents/skills/nitro-ui')
      await mkdir(upstreamSkillDir, { recursive: true })
      await writeFile(join(upstreamSkillDir, 'SKILL.md'), '---\nname: nitro-ui\ndescription: test\n---\n')

      const existingAgents = '# NitroUI app\n\nUse the [nitro-ui skill](.agents/skills/nitro-ui/SKILL.md).'
      await writeFile(join(dir, 'AGENTS.md'), existingAgents)

      const first = await initMacOS({ root: dir, quiet: true })
      expect(first.created).toContain(installedSkillRel)
      expect(first.created).not.toContain('AGENTS.md')

      const agentsAfterFirst = await readFile(join(dir, 'AGENTS.md'), 'utf8')
      expect(agentsAfterFirst.startsWith(`${existingAgents}\n\n## macOS\n`)).toBe(true)
      expect(agentsAfterFirst).toContain(installedSkillRel)
      expect(await readFile(join(upstreamSkillDir, 'SKILL.md'), 'utf8')).toContain('name: nitro-ui')

      const second = await initMacOS({ root: dir, quiet: true })
      expect(second.created).toEqual([])
      expect(await readFile(join(dir, 'AGENTS.md'), 'utf8')).toBe(agentsAfterFirst)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('init does not overwrite customized SKILL.md or duplicate existing macOS AGENTS.md section', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nitro-macos-agents-custom-'))
    try {
      await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'custom-app' }))
      const skillDir = join(dir, '.agents/skills/nitro-ui-macos')
      await mkdir(skillDir, { recursive: true })
      const customSkill = '---\nname: nitro-ui-macos\ndescription: custom\n---\n\nCustom notes.\n'
      await writeFile(join(skillDir, 'SKILL.md'), customSkill)

      const customAgents = '# App\n\n## macos\n\nCustom macOS instructions.\n'
      await writeFile(join(dir, 'AGENTS.md'), customAgents)

      const result = await initMacOS({ root: dir, quiet: true })
      expect(result.skipped).toContain(installedSkillRel)
      expect(await readFile(join(dir, installedSkillRel), 'utf8')).toBe(customSkill)
      expect(await readFile(join(dir, 'AGENTS.md'), 'utf8')).toBe(customAgents)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('init does not duplicate when AGENTS.md already references the skill under a different heading', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nitro-macos-agents-ref-'))
    try {
      await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'ref-app' }))
      const customAgents = `# App\n\n## Desktop\n\nSee [${installedSkillRel}](${installedSkillRel}).\n`
      await writeFile(join(dir, 'AGENTS.md'), customAgents)

      await initMacOS({ root: dir, quiet: true })
      expect(await readFile(join(dir, 'AGENTS.md'), 'utf8')).toBe(customAgents)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test.skipIf(notMacOS)('CLI create --no-install installs SKILL.md and appends macOS section to scaffolded AGENTS.md', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'nitro-macos-create-agents-'))
    try {
      const fakeBin = join(workspace, 'bin')
      await mkdir(fakeBin, { recursive: true })
      const fakeBunx = join(fakeBin, 'bunx')
      await writeFile(
        fakeBunx,
        `#!/bin/sh
set -eu
target="$2"
mkdir -p "$target/.agents/skills/nitro-ui"
printf '{"name":"demoapp","private":true,"dependencies":{"nitro-ui-core":"0.5.0"}}\\n' > "$target/package.json"
printf '# NitroUI app\\n\\nUpstream instructions.\\n' > "$target/AGENTS.md"
printf -- '---\\nname: nitro-ui\\ndescription: upstream\\n---\\n' > "$target/.agents/skills/nitro-ui/SKILL.md"
`,
      )
      await chmod(fakeBunx, 0o755)

      const appDir = join(workspace, 'DemoApp')
      const result = await runCapture(
        [process.execPath, binPath, 'create', appDir, '--no-install'],
        {
          cwd: workspace,
          env: { ...process.env, PATH: `${fakeBin}:${process.env.PATH ?? ''}` },
        },
      )
      expect(result.exitCode).toBe(0)

      const templateContents = await readFile(templateSkillPath, 'utf8')
      expect(await readFile(join(appDir, installedSkillRel), 'utf8')).toBe(templateContents)

      const agents = await readFile(join(appDir, 'AGENTS.md'), 'utf8')
      expect(agents).toContain('Upstream instructions.')
      expect(agents).toContain('## macOS')
      expect(agents).toContain(installedSkillRel)
      expect(agents.match(/^## macOS$/gm)).toHaveLength(1)

      // Running `init` afterwards must be a no-op for agent files.
      const rerun = await runCapture([process.execPath, binPath, 'init', '--root', appDir], { cwd: workspace })
      expect(rerun.exitCode).toBe(0)
      expect(await readFile(join(appDir, 'AGENTS.md'), 'utf8')).toBe(agents)
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })

  test('init preserves existing package.json key order when adding scripts', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nitro-macos-pkgorder-'))
    try {
      await writeFile(
        join(dir, 'package.json'),
        JSON.stringify(
          {
            name: 'ordered-app',
            private: true,
            type: 'module',
            scripts: { start: 'nitro-ui start' },
            dependencies: { react: '19.3.0' },
          },
          undefined,
          2,
        ),
      )
      await initMacOS({ root: dir, quiet: true })
      const updated = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')) as Record<string, unknown>
      expect(Object.keys(updated)).toEqual(['name', 'private', 'type', 'scripts', 'dependencies'])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
