#pragma once
// The dev tools' shared state and UI. Everything here runs on the UI thread (which is also the JS thread), but `isTestRun`
// and `savedBundleDirectory`, which the workers call too.

#include "DevHost.hpp"
#include <NitroModules/Callback.hpp>
#include <functional>
#include <optional>
#include <string>
#include <utility>
#include <vector>

namespace margelo::nitro::dev {

using renderer::report;

/** Runs `function` from a XAML or timer callback, which no exception may leave. */
template <typename Function>
void guarded(Function&& function) {
  try {
    function();
  } catch (...) {
    report();
  }
}

inline std::wstring wide(const std::string& text) {
  return std::wstring(winrt::to_hstring(text));
}

/** The server the current runtime loaded from. */
struct Session {
  std::string serverURL;
  /** The version of the app bundle that runs; nullopt when an older dev server sent none. */
  std::optional<std::string> bundleID;
  /** The saved bundle runs because the server did not answer. */
  bool offline = false;
  /** The app bundle ran (not only the dev client, as when the server reported a build error). */
  bool appLoaded = false;
};

using OpenHandler = std::function<void(const std::string& url)>;

// ----------------------------------------------------------------------------------------- DevSession.cpp
std::optional<Session>& currentSession();
/** What `DevBundles.openAfterRestart` (or the launcher) chose for the next load. */
std::optional<std::string>& pendingServer();
/** `-NitroUIDevServerURL <url>`, else `NITRO_DEV_SERVER_URL`. */
std::optional<std::string> launchServerURL();
/** `-NitroUITestRun YES`: an automated run, which neither saves bundles nor remembers its server. */
bool isTestRun();
/** The server the launcher shows first: the last one an app ran from, else http://127.0.0.1:8081. */
std::string rememberedServerURL();
void rememberServerURL(const std::string& url);
/** Ctrl+R, the dev menu's and the error sheet's Reload: the JS client's reload when it set one, else a native reload. */
void triggerReload();
/**
 Loads from `url`, as the launcher's Connect does. A load still in flight is superseded. The saved bundle of `url` runs
 without a download when the server says it is current, and as an offline bundle when the server does not answer.
 */
void loadFrom(const std::string& url);
/** How many loads started (the dev loop test). */
uint64_t loadsStarted();
/** Whether a load is in flight: started, and its result not delivered yet (the dev loop test). */
bool loadInFlight();
/** The app's name for dev window titles. */
std::wstring appName();
/** Quits the app, as closing its only window does. */
void quitApp();
/** Registers the dev UI's pieces with `ui::onLayerChanged` (DevUI.cpp, DevErrors.cpp). Once. */
void registerUIRedraws();
void registerErrorRedraws();

struct SavedBundle {
  std::string serverURL;
  /** Local time, for the launcher. */
  std::wstring savedAt;
  uint64_t size = 0;
};
std::vector<SavedBundle> savedBundles();
/** Where the saved bundle of `url` is kept, and the file that remembers the last server (the dev loop test checks them). */
std::filesystem::path savedBundleDirectory(const std::string& url);
std::filesystem::path rememberedServerFile();

// ----------------------------------------------------------------------------------------- DevUI.cpp
namespace ui {
/**
 The layer the dev UI draws in: on top of the root window's content, or of the launcher window's while there is no
 root window (before the app loaded, or while the server reports a build error). `create` opens the launcher window
 when needed.
 */
mux::Controls::Grid layer(bool create = true);
/** The root window was shown: the dev UI moves into it, and the launcher closes unless it is picking a server. */
void attachAppWindow(mux::Controls::Grid host);
/** The root window is about to close (a reload): the dev UI moves to the launcher window when it is next needed. */
void detachAppWindow();
bool hasAppWindow();
/** Registers a function that draws a piece of the dev UI again in a new layer. */
void onLayerChanged(std::function<void()> redraw);
/** Closes the launcher window and drops every element. At exit. */
void shutdown();
/** A brush from the dev UI's palette, for the current theme. */
mux::Media::Brush brush(uint32_t lightRGB, uint32_t darkRGB);
bool isDark();
/** A card: rounded, bordered, the theme's background. */
mux::Controls::Border card();
mux::Controls::Button button(const std::wstring& text, std::function<void()> onClick);
mux::Controls::TextBlock text(const std::wstring& value, double size = 13, bool bold = false);
/** Takes `element` out of the panel it is in, if any. */
void removeElement(const mux::UIElement& element);
/** Runs `task` once after `milliseconds`. */
void after(int milliseconds, std::function<void()> task);
/**
 Focuses `control` now, or once it is in the tree (before its first layout, Focus does nothing). `focused`, if given,
 runs once it has the focus.
 */
void focusWhenLoaded(const mux::Controls::Control& control, std::function<void()> focused = nullptr);
/** What has the focus in the window the dev UI draws in, unless it is the dev UI: to give back when the dev UI goes. */
winrt::weak_ref<mux::DependencyObject> appFocus();
/** Whether the focus is in `element`. */
bool hasFocusWithin(const mux::UIElement& element);
/** Focuses `element` again, if it is still in a window. */
void restoreFocus(const winrt::weak_ref<mux::DependencyObject>& element);

// Loading indicator
void showLoading(bool reload);
void hideLoading();
/**
 The app is exiting: the loading indicator goes, its launcher window does not open later, and nothing shows in its
 place (hideLoading would present the error sheet, which opens the launcher window when the app has none).
 */
void dropLoading();
/** A reload's indicator is showing: the error sheet waits for the new runtime. */
bool isReloading();

// Toast
void showToast(const std::wstring& message, const std::string& symbol, std::function<void()> onPress);
void hideToast();

// Dev menu
void setSwitchServerHandler(std::optional<Callback<void()>> handler);
void setConnected(bool connected);
void toggleMenu();
void hideMenu();
bool menuVisible();
/** Ctrl+Shift+D and the menu's Change Dev Server. */
void switchServer();

/** The launcher window as the dev loop test sees it: how often it was activated, and its server field. */
struct LauncherProbe {
  uint64_t activations = 0;
  bool fieldFocused = false;
  std::wstring fieldText;
  std::wstring errorText;
};
LauncherProbe launcherProbe();
} // namespace ui

// ----------------------------------------------------------------------------------------- Launcher (DevUI.cpp)
namespace launcher {
/**
 Opens `onOpen` with the pending server, or on the first call with the launch argument's server (else the remembered
 one); otherwise shows the server list until one is picked. `onClose` adds a Close button.
 */
void show(OpenHandler onOpen, std::function<void()> onClose, bool fromJs);
/** Shows the server list with an error, as after a failed load. The server picked is loaded. */
void showWithError(const std::wstring& message, const std::string& attemptedURL);
/** Hides the server list (the launcher window closes when the root window shows the app). */
void hide();
bool visible();
/** The launcher window's status line while there is no root window: loading, or waiting for a build. */
void setStatus(const std::wstring& status);
void markAppLoaded();
/** Drops the JS callbacks before the runtime goes away. */
void releaseJsCallbacks();
} // namespace launcher

// ----------------------------------------------------------------------------------------- DevErrors.cpp
namespace errors {
void setReloadHandler(std::optional<Callback<void()>> handler);
bool hasReloadHandler();
void callReloadHandler();
void configure(const std::string& serverURL);
void show(const std::string& message, const std::string& title);
void showBuildError(const std::string& message, const std::string& title);
void hideBuildError();
void hide();
/** Shows the sheet if one was asked for, unless a reload is loading. */
void present();
/** Draws the banner of errors and warnings the sheet isn't showing (or hides it). */
void updateBanner();
bool sheetVisible();
/** The errors and warnings held (a message logged again counts once). */
size_t reportCount();
/** Escape: closes the sheet unless it shows a build error. */
bool dismissSheet();
/** Drops the sheet, the banner and the reports, and their XAML. At exit. */
void shutdown();
/**
 While set, errors and build errors are dropped (and printed) rather than shown: the old runtime's, as it is torn down
 for the next one, with the app's window detached. Shown, they would draw the sheet into a launcher window made for it.
 */
void setDropping(bool dropping);
} // namespace errors

/** Drops the error sheet's JS reload callback before the runtime goes away. */
void releaseErrorCallbacks();

} // namespace margelo::nitro::dev
