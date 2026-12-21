// Checks the example's crash report (windows/native/CrashReport.cpp) against windows/native/CrashProbe.cpp, in each
// built configuration (Debug and Release under windows/build; pass --debug or --release for one). The report is
// opt-in: without NITRO_WINDOWS_CRASH_REPORT (or a self-test) nothing of it is installed, and a crash ends the app as
// it would without the report, exit code included. With it, the same crashes end the same way, after the report's lines; an exception the app catches,
// or a XAML exception the app's own handler marks handled, lets the app go on.
//
// Usage: bun scripts/crashReportTest.ts [--debug|--release]
import { spawnSync } from 'bun'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const app = join(import.meta.dir, '..')
// The PC's own architecture (an x64 Bun under emulation on ARM64 still reports ARM64 here), as `build` defaults to.
const hostArch = (process.env.PROCESSOR_ARCHITEW6432 ?? process.env.PROCESSOR_ARCHITECTURE ?? '').toUpperCase() === 'ARM64' ? 'arm64' : 'x64'
const buildDirectory = join(app, 'windows', 'build', ...(hostArch === 'arm64' ? ['arm64'] : []))
const built = (config: string) => existsSync(join(buildDirectory, config, 'NitroUIExample.exe'))
const argv = process.argv.slice(2)
const configs = (argv.includes('--debug') || argv.includes('--release') ? ['Debug', 'Release'].filter((config) => argv.includes(`--${config.toLowerCase()}`)) : ['Debug', 'Release']).filter(built)
if (configs.length === 0) {
  console.error('No build of the example to check: build it first (bun run build, bun run build:release).')
  process.exit(1)
}

// Bun keeps the low byte of a Windows exit code.
const ACCESS_VIOLATION = 0xc0000005 & 0xff // 5
const STOWED_EXCEPTION = 0xc000027b & 0xff // 123

/** The report's own lines (the probe prints NITRO_CRASH_PROBE lines, which are not among them). */
const REPORT_LINE = /^NITRO_(CRASH|CRASH_FRAME|CRASH_DUMP|CRASH_REPORT|FAULT|ESCAPED)\b/m

type Case = {
  probe: string
  report: boolean
  exit: number
  /** Lines the output must have. */
  has: RegExp[]
}

const cases: Case[] = [
  { probe: 'state', report: false, exit: 0, has: [/^NITRO_CRASH_PROBE to_hresult handler none$/m] },
  { probe: 'state', report: true, exit: 0, has: [/^NITRO_CRASH_REPORT on$/m, /^NITRO_CRASH_PROBE to_hresult handler set$/m] },
  { probe: 'fault', report: false, exit: ACCESS_VIOLATION, has: [/^NITRO_CRASH_PROBE fault next$/m] },
  { probe: 'fault', report: true, exit: ACCESS_VIOLATION, has: [/^NITRO_FAULT 0xC0000005, writing 0x0 at NitroUIExample\.exe\+0x[0-9a-f]+/m] },
  { probe: 'escape', report: false, exit: STOWED_EXCEPTION, has: [/^NITRO_CRASH_PROBE escape next$/m] },
  {
    probe: 'escape',
    report: true,
    exit: STOWED_EXCEPTION,
    has: [/^NITRO_ESCAPED class std::runtime_error: thrown out of a DispatcherQueue task, reaching a WinRT caller at .*from a DispatcherQueue handler/m],
  },
  { probe: 'caught', report: false, exit: 0, has: [/^NITRO_CRASH_PROBE caught: thrown by the app's own object$/m] },
  { probe: 'caught', report: true, exit: 0, has: [/^NITRO_CRASH_PROBE caught: thrown by the app's own object$/m] },
  { probe: 'chain', report: false, exit: 0, has: [/^NITRO_CRASH_PROBE caught: thrown by the app's own object$/m, /^NITRO_CRASH_PROBE chain: the app's to_hresult handler ran [1-9]\d* times$/m] },
  { probe: 'chain', report: true, exit: 0, has: [/^NITRO_CRASH_PROBE caught: thrown by the app's own object$/m, /^NITRO_CRASH_PROBE chain: the app's to_hresult handler ran [1-9]\d* times$/m] },
  { probe: 'xaml', report: false, exit: STOWED_EXCEPTION, has: [/^NITRO_CRASH_PROBE xaml next$/m] },
  {
    probe: 'xaml',
    report: true,
    exit: STOWED_EXCEPTION,
    has: [/^NITRO_CRASH unhandled exception in a XAML callback 0x80004005 .*: thrown out of a XAML Rendering handler$/m],
  },
  { probe: 'handled', report: false, exit: 0, has: [/^NITRO_CRASH_PROBE handled: thrown out of a XAML Rendering handler$/m] },
  {
    probe: 'handled',
    report: true,
    exit: 0,
    has: [/^NITRO_CRASH unhandled exception in a XAML callback/m, /^NITRO_CRASH_PROBE handled: thrown out of a XAML Rendering handler$/m],
  },
]

/** Generous: a launch takes about a second here and longer on a hosted runner. */
const RUN_LIMIT_MS = 90_000

async function runProbe(config: string, probe: Case) {
  const env: Record<string, string | undefined> = { ...process.env, NITRO_WINDOWS_CRASH_PROBE: probe.probe }
  // Either of these turns the report on.
  delete env.NITRO_WINDOWS_SELF_TEST
  delete env.NITRO_WINDOWS_CRASH_REPORT
  if (probe.report) env.NITRO_WINDOWS_CRASH_REPORT = '1'
  // Debug with the JS bundled into the build: the probe needs no dev server.
  const args = ['x', 'nitro-ui-windows', 'run', '--attach', '--skip-build', ...(config === 'Release' ? ['--release'] : ['--no-dev-server'])]
  const child = Bun.spawn(['bun', ...args], { cwd: app, env, stdout: 'pipe', stderr: 'pipe' })
  // `bun x` starts the CLI, which starts the app: a run that hangs is ended with all of them.
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    endTree(child.pid)
  }, RUN_LIMIT_MS)
  try {
    const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
    const exit = await child.exited
    const output = `${stdout}\n${stderr}`.replace(/\r\n/g, '\n')
    return { exit, output: timedOut ? `${output}\nnot ended within ${RUN_LIMIT_MS / 1000} s: ended with its processes` : output }
  } finally {
    clearTimeout(timer)
    if (child.exitCode === null && child.signalCode === null) endTree(child.pid)
  }
}

/** Ends the process `pid` and everything it started. */
function endTree(pid: number) {
  spawnSync(['taskkill', '/PID', String(pid), '/T', '/F'], { stdout: 'ignore', stderr: 'ignore', windowsHide: true })
}

let failures = 0
for (const config of configs) {
  for (const probe of cases) {
    const name = `${config} ${probe.probe}, report ${probe.report ? 'on' : 'off'}`
    const { exit, output } = await runProbe(config, probe)
    const problems: string[] = []
    if (exit !== probe.exit) problems.push(`exited with ${exit}, expected ${probe.exit}`)
    for (const line of probe.has) if (!line.test(output)) problems.push(`no line matching ${line}`)
    if (!probe.report && REPORT_LINE.test(output)) problems.push(`a report line with the report off: ${output.match(REPORT_LINE)?.[0]}`)
    if (problems.length === 0) {
      console.log(`ok   ${name}`)
    } else {
      failures++
      console.log(`FAIL ${name}: ${problems.join('; ')}`)
      console.log(output.split('\n').filter((line) => line.startsWith('NITRO_') || line.includes('exited with') || line.startsWith('not ended')).join('\n'))
    }
  }
}

console.log(`${cases.length * configs.length - failures} passed, ${failures} failed (${configs.join(', ')})`)
process.exit(failures === 0 ? 0 : 1)
