import { spyOn } from 'bun:test'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CreateCommandOptions } from '../src/create'
import { CommandFailedError } from '../src/run'

export type CreateStep =
  | ({ command: string[] } & CreateCommandOptions)
  | { prepare: string; options?: unknown }

export interface CreateSandbox {
  /** The current directory while the sandbox is open. */
  directory: string
  /** What create ran, in order. */
  steps: CreateStep[]
  /** Stands in for the commands create runs: create-nitro-ui writes a package.json, as the real one does. */
  run: (command: string[], options: CreateCommandOptions) => Promise<void>
  /** `run`, with `bun x` or `bun install` failing as they do offline. */
  failing: (step: 'x' | 'install') => CreateSandbox['run']
  prepare: (root: string, options?: unknown) => Promise<void>
  dependencies: (app: string) => Promise<Record<string, string>>
  close: () => Promise<void>
}

/** A temporary current directory to run a CLI's create in, with its commands and prepare step replaced by records. */
export async function openCreateSandbox(): Promise<CreateSandbox> {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'nitro-create-')))
  const originalCwd = process.cwd()
  process.chdir(directory)
  const steps: CreateStep[] = []
  const run: CreateSandbox['run'] = async (command, options) => {
    steps.push({ command: command, ...options })
    if (command[1] === 'x') {
      const target = command[3]!
      await mkdir(target, { recursive: true })
      await writeFile(join(target, 'package.json'), '{"name":"scaffold","dependencies":{"react":"19.3.0"}}\n')
    }
  }
  return {
    directory: directory,
    steps: steps,
    run: run,
    failing: (step) => async (command, options) => {
      if (command[1] === step) throw new CommandFailedError(command, 1)
      await run(command, options)
    },
    prepare: async (root, options) => {
      steps.push(options === undefined ? { prepare: root } : { prepare: root, options: options })
    },
    dependencies: async (app) => {
      const manifest = JSON.parse(await readFile(join(directory, app, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }
      return manifest.dependencies
    },
    close: async () => {
      process.chdir(originalCwd)
      await rm(directory, { recursive: true, force: true })
    },
  }
}

/** Runs `action` with console.log captured, and returns what it printed. */
export async function printedBy(action: () => Promise<unknown>): Promise<string> {
  const log = spyOn(console, 'log').mockImplementation(() => {})
  try {
    await action()
    return log.mock.calls.map((call) => call.join(' ')).join('\n')
  } finally {
    log.mockRestore()
  }
}
