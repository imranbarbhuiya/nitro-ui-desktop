import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { z } from 'zod'

// Fails when the Windows example's self-test skipped a check CI does not expect it to skip. `--allow-covered` is how
// many checks may be skipped because of another app's window.
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { label: { type: 'string' }, 'allow-covered': { type: 'string', default: '0' } },
})
const [file] = positionals
const maxCovered = Number(values['allow-covered'])
if (file === undefined || values.label === undefined || !Number.isInteger(maxCovered)) {
  throw new Error('Usage: bun scripts/windows/checkSkips.ts <self-test result> --label <name> [--allow-covered <count>]')
}

const result = z
  .object({ checksPassed: z.number(), checksFailed: z.number(), checksSkipped: z.number(), skipped: z.array(z.string()) })
  .parse(JSON.parse(await readFile(file, 'utf8')))

// The skip of the glass blur check where acrylic draws its fallback (NITRO_SELFTEST_ALLOW_ACRYLIC_FALLBACK, set for
// these jobs) is expected: that skip, by its name and reason, and no other.
const acrylic =
  /^glass: the material shows what is behind it blurred: the stripes' edges under the card are gradients, not steps: the acrylic draws its solid fallback color: /
const covered =
  /: the window (is covered there|was covered at frame)|: the app's window is not in the foreground|: Explorer runs \(its shell window is up\) but its desktop has no folder view|: another app's window (\(.+\) )?(is under the pointer|took the foreground)/
// A window of the app itself (a popup a check left up, say) is a failure of the app, not of the runner.
const own = /\(NitroUIExample\.exe\)/
// A window the self-test could not name ("no window", or a process whose name it could not read) may be one of the app itself.
const unnamed = /\((by )?no window[) ]|\(\?\)/

for (const line of result.skipped.filter((line) => acrylic.test(line))) console.log(`::notice::${line}`)
const skipped = result.skipped.filter((line) => !acrylic.test(line))
console.log(`${values.label} self-test: passed=${result.checksPassed} failed=${result.checksFailed} skipped=${result.checksSkipped}`)

const allowed = maxCovered === 0 ? [] : skipped.filter((line) => covered.test(line) && !own.test(line) && !unnamed.test(line))
const other = skipped.filter((line) => !allowed.includes(line))
if (allowed.length > 0) {
  console.log(`::warning::${allowed.length} self-test checks skipped: another window covered the app or kept it from the front:\n${allowed.join('\n')}`)
}
if (other.length > 0) {
  console.error(`::error::Skipped self-test checks:\n${other.join('\n')}`)
  process.exit(1)
}
if (allowed.length > maxCovered) {
  console.error(`::error::${allowed.length} self-test checks skipped as covered, more than the ${maxCovered} allowed`)
  process.exit(1)
}
