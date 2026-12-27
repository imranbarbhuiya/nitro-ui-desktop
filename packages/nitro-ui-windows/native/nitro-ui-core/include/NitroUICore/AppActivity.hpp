#pragma once
#include <functional>
#include <memory>

namespace margelo::nitro::core {

/** Where the app's windows are relative to the user. `Background` also covers an app without a visible window. */
enum class AppActivity { Active, Inactive, Background };

/**
 The app as a whole: active while the foreground window is one of this process's, inactive while another app's is, and
 in the background while every window is minimized, hidden or closed. UI thread.
 */
AppActivity appActivity();

/** The same for one top-level window. A dialog or menu of the app in front of it counts as the window being active. */
AppActivity windowActivity(void* hwnd);

/**
 Calls `listener` on the UI thread whenever the foreground window changes, or a window of this process is shown, hidden,
 minimized or restored, until the returned handle is released. A listener compares the state itself: most calls change
 nothing. UI thread, the release included.
 */
std::shared_ptr<void> observeAppActivity(std::function<void()> listener);

} // namespace margelo::nitro::core
