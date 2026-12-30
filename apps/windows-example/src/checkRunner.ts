export type Check = {
  name: string
  /** Resolves with what was seen if the check passed; throws with what was seen if not. */
  run: () => Promise<string>
}

/** `text` for one field of a result line. */
export const oneLine = (text: string) => text.replace(/[\t\r\n]+/g, ' ')
export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
export const sleep = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds))

/** A finished check as the native self-test reads it: `PASS` or `FAIL`, milliseconds, name and detail, separated by tabs. */
export function resultLine(result: { name: string; passed: boolean; detail: string; milliseconds: number }): string {
  return `${result.passed ? 'PASS' : 'FAIL'}\t${result.milliseconds}\t${oneLine(result.name)}\t${oneLine(result.detail)}\n`
}

/** Runs every check once, in order, giving each one's result line to `onResult` as it finishes. */
export async function runChecks(checks: Check[], onResult: (line: string) => void): Promise<void> {
  for (const check of checks) {
    const started = Date.now()
    let passed = true
    let detail: string
    try {
      detail = await check.run()
    } catch (error) {
      passed = false
      detail = messageOf(error)
    }
    onResult(resultLine({ name: check.name, passed: passed, detail: detail, milliseconds: Date.now() - started }))
  }
}
