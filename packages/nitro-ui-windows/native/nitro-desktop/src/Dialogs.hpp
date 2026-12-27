#pragma once

#include <windows.h>

namespace margelo::nitro::desktop::dialogs {

// UI thread only. Cancel both the visible dialog and requests waiting to be presented.
void close(HWND owner) noexcept;
void teardown() noexcept;

} // namespace margelo::nitro::desktop::dialogs
