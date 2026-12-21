import { describe, expect, test } from 'bun:test'
import { processStartTime } from '../src/windowsProcess'

describe.skipIf(process.platform !== 'win32')('processStartTime', () => {
  test("give a running process's start time, and none once it has exited", async () => {
    const own = processStartTime(process.pid)
    expect(own).toBeDefined()
    expect(Math.abs((own ?? 0) - performance.timeOrigin)).toBeLessThan(60_000)
    const child = Bun.spawn([process.execPath, '-e', 'await Bun.sleep(5000)'])
    const started = processStartTime(child.pid)
    expect(started).toBeGreaterThanOrEqual(own ?? 0)
    child.kill()
    await child.exited
    expect(processStartTime(child.pid)).toBeUndefined()
  })
})
