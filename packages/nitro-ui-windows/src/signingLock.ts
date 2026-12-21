import { dlopen, FFIType, ptr } from 'bun:ffi'

/**
 * The lock a `package` that signs holds from its first look at the certificate until it has removed what it imported,
 * so that one run never takes another's imported certificate for one the user installed, nor removes it (or an
 * intermediate) while the other signs with it, and only one run at a time changes the import record. It is a named
 * mutex in the user's logon session: Windows releases it when the process that holds it ends, however it ends, so a
 * killed run leaves no stale lock.
 */
export interface SigningLock {
  /** Releases the lock; later calls do nothing. */
  release(): void
}

const WAIT_OBJECT_0 = 0
const WAIT_ABANDONED = 0x80
const WAIT_TIMEOUT = 0x102

/** The mutex's name: one per user in the logon session (a name may hold no backslash after its namespace). */
export function signingLockName(env: Record<string, string | undefined> = process.env): string {
  const user = `${env.USERDOMAIN ?? ''}-${env.USERNAME ?? 'user'}`.replace(/[^A-Za-z0-9._-]/g, '_')
  return `Local\\nitro-ui-windows-signing-${user}`
}

let kernel32: ReturnType<typeof openKernel32> | undefined

function openKernel32() {
  return dlopen('kernel32.dll', {
    CreateMutexW: { args: [FFIType.ptr, FFIType.i32, FFIType.ptr], returns: FFIType.ptr },
    WaitForSingleObject: { args: [FFIType.ptr, FFIType.u32], returns: FFIType.u32 },
    ReleaseMutex: { args: [FFIType.ptr], returns: FFIType.i32 },
    CloseHandle: { args: [FFIType.ptr], returns: FFIType.i32 },
  }).symbols
}

/**
 * Takes the signing lock. Another process holding it: with `wait`, waits for it (calling `onWait` once), else returns
 * undefined. A mutex belongs to the thread that took it, so this and `release` run on the main thread, polling.
 */
export async function acquireSigningLock(options: { wait: boolean; onWait?: () => void; name?: string }): Promise<SigningLock | undefined> {
  kernel32 ??= openKernel32()
  const api = kernel32
  const name = Buffer.from(`${options.name ?? signingLockName()}\0`, 'utf16le')
  const handle = api.CreateMutexW(null, 0, ptr(name))
  if (handle === null) throw new Error('Could not create the signing lock (CreateMutexW failed).')
  let waiting = false
  for (;;) {
    const result = api.WaitForSingleObject(handle, 0)
    if (result === WAIT_OBJECT_0 || result === WAIT_ABANDONED) {
      let held = true
      return {
        release: () => {
          if (!held) return
          held = false
          api.ReleaseMutex(handle)
          api.CloseHandle(handle)
        },
      }
    }
    if (result !== WAIT_TIMEOUT || !options.wait) {
      api.CloseHandle(handle)
      if (result !== WAIT_TIMEOUT) throw new Error(`Could not take the signing lock (WaitForSingleObject returned ${result}).`)
      return undefined
    }
    if (!waiting) {
      waiting = true
      options.onWait?.()
    }
    await Bun.sleep(250)
  }
}
