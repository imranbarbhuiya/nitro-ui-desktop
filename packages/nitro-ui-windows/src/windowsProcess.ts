import { dlopen, FFIType, ptr } from 'bun:ffi'

let kernel32: ReturnType<typeof openKernel32> | undefined

function openKernel32() {
  return dlopen('kernel32.dll', {
    OpenProcess: { args: [FFIType.u32, FFIType.i32, FFIType.u32], returns: FFIType.ptr },
    GetProcessTimes: { args: [FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
    GetExitCodeProcess: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
    CloseHandle: { args: [FFIType.ptr], returns: FFIType.i32 },
  }).symbols
}

const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
const STILL_ACTIVE = 259
/** 1601-01-01 (FILETIME's epoch) to 1970-01-01, in 100 ns units. */
const FILETIME_UNIX_EPOCH = 116_444_736_000_000_000n

/**
 * When the running process with this ID was created, in ms since the epoch, as Windows records it; undefined when no
 * such process runs, or this user may not query it (another user's). Recorded with a process ID, it tells that process
 * from a later one that Windows has given the same ID.
 */
export function processStartTime(pid: number): number | undefined {
  kernel32 ??= openKernel32()
  const handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid)
  if (handle === null) return undefined
  try {
    // An exited process stays queryable while anything holds a handle to it.
    const exitCode = new Uint32Array(1)
    if (kernel32.GetExitCodeProcess(handle, ptr(exitCode)) === 0 || exitCode[0] !== STILL_ACTIVE) return undefined
    const times = new BigUint64Array(4)
    if (kernel32.GetProcessTimes(handle, ptr(times, 0), ptr(times, 8), ptr(times, 16), ptr(times, 24)) === 0) return undefined
    return Number((times[0]! - FILETIME_UNIX_EPOCH) / 10_000n)
  } finally {
    kernel32.CloseHandle(handle)
  }
}
