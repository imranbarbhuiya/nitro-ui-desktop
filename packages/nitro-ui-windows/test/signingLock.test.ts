import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { acquireSigningLock, signingLockName } from '../src/signingLock'

const lockModule = join(import.meta.dir, '..', 'src', 'signingLock.ts')

/** Whether another process gets the lock now, without waiting. */
async function otherProcessGets(name: string): Promise<boolean> {
  const script = `import { acquireSigningLock } from ${JSON.stringify(lockModule)}; const lock = await acquireSigningLock({ wait: false, name: ${JSON.stringify(name)} }); console.log(lock === undefined ? 'busy' : 'got'); lock?.release()`
  const child = Bun.spawn([process.execPath, '-e', script], { stdout: 'pipe', stderr: 'pipe' })
  const [out] = await Promise.all([new Response(child.stdout).text(), child.exited])
  return out.trim() === 'got'
}

describe('signing lock', () => {
  test('is one per user in the logon session', () => {
    expect(signingLockName({ USERDOMAIN: 'PC', USERNAME: 'some one\\x' })).toBe('Local\\nitro-ui-windows-signing-PC-some_one_x')
  })

  test.skipIf(process.platform !== 'win32')('keep other processes out while held, and let them in once released', async () => {
    const name = `Local\\nitro-ui-windows-signing-test-${process.pid}-${Date.now()}`
    const lock = await acquireSigningLock({ wait: false, name: name })
    expect(lock).toBeDefined()
    expect(await otherProcessGets(name)).toBe(false)
    lock?.release()
    lock?.release()
    expect(await otherProcessGets(name)).toBe(true)
  })

  test.skipIf(process.platform !== 'win32')('wait for a holder that ends without releasing it', async () => {
    const name = `Local\\nitro-ui-windows-signing-test-${process.pid}-${Date.now()}-killed`
    const script = `import { acquireSigningLock } from ${JSON.stringify(lockModule)}; await acquireSigningLock({ wait: false, name: ${JSON.stringify(name)} }); console.log('held'); await Bun.sleep(60000)`
    const holder = Bun.spawn([process.execPath, '-e', script], { stdout: 'pipe' })
    const reader = holder.stdout.getReader()
    await reader.read()
    let waited = false
    const lock = acquireSigningLock({ wait: true, name: name, onWait: () => (waited = true) })
    await Bun.sleep(500)
    expect(waited).toBe(true)
    holder.kill()
    expect(await lock).toBeDefined()
    ;(await lock)?.release()
  })
})
