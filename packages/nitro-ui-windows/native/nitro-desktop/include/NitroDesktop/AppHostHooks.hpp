#pragma once

#include <functional>
#include <windows.h>

namespace margelo::nitro::desktop::app {

/** Called once before the first bundle. MSIX startup task discovery completes asynchronously. */
void prepare(std::function<void()> ready);
void windowShown(HWND hwnd);
void shutdown() noexcept;
/** The second process can quit in the same JS turn in which it starts redirecting its activation. */
void exitWhenReady(std::function<void()> exit);

} // namespace margelo::nitro::desktop::app
