#pragma once

#include <windows.h>

namespace margelo::nitro::desktop::app {

void closeDesktopWindows();
void detachViewAttachments() noexcept;
bool keepHostForDesktopWindows();
void quitIfLastWindowClosed();
bool isDesktopWindow(HWND hwnd);
void toggleDesktopWindowFullscreen(HWND hwnd);
void bringDesktopWindowsToFront(HWND main, HWND owner);

} // namespace margelo::nitro::desktop::app
