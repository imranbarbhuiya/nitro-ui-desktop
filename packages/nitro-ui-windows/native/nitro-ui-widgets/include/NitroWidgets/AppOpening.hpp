#pragma once
#include <functional>
#include <string>

namespace margelo::nitro::widgets {

// What a click on a widget does. Windows starts a new process for every launch of a desktop app, so that process looks
// for a window of the app first and hands the click over to it.

/** Before the app's argument with the clicked link, which is missing when the widget opens the app itself. */
inline constexpr wchar_t kOpenArgument[] = L"-NitroUIWidgetOpen";

/** Starts the app for a click on a widget. `url` is empty for one without a link. Throws when Windows can't. */
void openApp(const std::string& url);

/** Whether `url` has the scheme that opens this app. */
bool opensThisApp(const std::string& url);

/** In a process `openApp` started: hands the click to the app if it runs already. This process then has nothing to do. */
bool handToRunningApp();

/** Receives the clicks other processes hand over, on the calling thread, until the process exits. */
void receiveOpens(std::function<void(const std::string& url)> onOpen);

} // namespace margelo::nitro::widgets
