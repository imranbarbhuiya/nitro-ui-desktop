#pragma once

#include <functional>
#include <string>
#include <windows.h>

namespace margelo::nitro::desktop::app {

/** Called once before the first bundle. MSIX startup task discovery completes asynchronously. */
void prepare(std::function<void()> ready);
void windowShown(HWND hwnd);
/** Brings the app to the front, and gives `url` to its onOpenUrl listeners unless it is empty. */
void open(const std::string& url);
void shutdown() noexcept;
/** The second process can quit in the same JS turn in which it starts redirecting its activation. */
void exitWhenReady(std::function<void()> exit);

} // namespace margelo::nitro::desktop::app
