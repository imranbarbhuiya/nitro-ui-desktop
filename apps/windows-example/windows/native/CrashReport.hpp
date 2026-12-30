#pragma once

#include <Windows.h>

namespace nitro_example {

/**
 Prints where `thread` (another one than the caller's, opened with THREAD_SUSPEND_RESUME and THREAD_GET_CONTEXT) is now,
 a NITRO_STALL_FRAME line per frame. Prints nothing when the crash report is off.
 */
void printStackOf(HANDLE thread);

} // namespace nitro_example
