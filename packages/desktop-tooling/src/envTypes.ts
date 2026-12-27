import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { tryPackageDirectory } from './packageDirectory'

const envModuleSchema = z.object({
  writeEnvTypes: z.custom<(root: string) => Promise<void>>((value) => typeof value === 'function'),
})

/**
 * Writes `nitro-env.d.ts`, the types of the app's `NITRO_PUBLIC_*` variables, with the installed NitroUI CLI, so it is
 * the same file `nitro-ui prepare` writes. Does nothing in an app without that CLI.
 */
export async function writeEnvTypes(root: string, searchRoots: string[]): Promise<void> {
  const cli = tryPackageDirectory('nitro-ui-cli', searchRoots)
  if (cli === undefined) return
  const path = join(cli, 'src/env.ts')
  if (existsSync(path) === false) return
  const imported: unknown = await import(path)
  await envModuleSchema.parse(imported).writeEnvTypes(root)
}
