// Force-included (`-include NitroWindows/Prelude.h`) into nitro-ui-windows' own C++ sources by the generated CMakeLists.
//
// Includes <windows.h> once, then removes the Win32 macros that collide with names in NitroUI and the Windows App SDK.
// Every later `#include <windows.h>` is a no-op, so the macros stay undefined in the rest of the file.
#pragma once

#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>

// winbase.h: `#define GetCurrentTime() GetTickCount()` breaks `Storyboard::GetCurrentTime` in the WinUI projection.
#undef GetCurrentTime
// wingdi.h: `#define ALTERNATE 1` breaks the generated `ModifierKey::ALTERNATE` enum member.
#undef ALTERNATE
// wingdi.h: `#define RELATIVE 2` breaks the generated `SwiftUIDateStyle::RELATIVE` enum member.
#undef RELATIVE
