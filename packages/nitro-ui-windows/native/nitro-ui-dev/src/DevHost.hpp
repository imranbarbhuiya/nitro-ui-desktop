#pragma once
// What the host (native/host/main.cpp) and the Debug-only dev tools share. Debug builds only: the generated CMakeLists
// builds nitro-ui-dev in Debug and defines NITRO_WINDOWS_DEV_TOOLS for the app there, and the host includes this header
// under `#if defined(NITRO_WINDOWS_DEV_TOOLS)`.

#include "WinUI.hpp"
#include <filesystem>
#include <functional>
#include <string>

namespace margelo::nitro::dev {

namespace mux = winrt::Microsoft::UI::Xaml;

/** The scripts a Debug runtime runs: the dev client, then the app unless the server reported a build error. */
struct DevScripts {
  std::filesystem::path client;
  /** Empty when the server could not build the app: the client runs alone and shows the build error. */
  std::filesystem::path app;
  /** The source URLs stack frames name, which the dev server's `/symbolicate` maps back to the sources. */
  std::string clientURL;
  std::string appURL;
};

/** What the host does for the dev loader. Every function runs on the UI thread. */
struct DevHostDelegate {
  /**
   Creates a runtime and runs `client`, then `app` when there is one, and shows the root window the app registered.
   Throws a `DevScriptError` naming the script that failed. False when the app is exiting (AppHost::exit before or
   during the run): what ran is not a load, and nothing more is shown.
   */
  std::function<bool(const DevScripts&)> run;
  /** Destroys the runtime and its root window, if any, keeping the window's placement for the next one. */
  std::function<void()> tearDown;
  /** Quits the app: the dev server launcher was closed while no app was loaded. */
  std::function<void()> quit;
  /**
   True once the app is exiting (AppHost::exit, also from a runtime teardown hook the dev loader's teardown ran, or the
   root window closed): a load that ends now shows nothing, the launcher included.
   */
  std::function<bool()> exiting;
};

/** A script failed to run: `app` false for the dev client, true for the app bundle. */
struct DevScriptError : std::runtime_error {
  DevScriptError(bool app, const std::string& message) : std::runtime_error(message), app(app) {}
  bool app;
};

/** The Debug dev session: which dev server the app loads from, across reloads. UI thread. */
class DevSession {
public:
  DevSession() = delete;

  /** Whether this launch loads its JS from a dev server: Debug builds do, unless launched with `-NitroUINoDevServer YES`. */
  static bool enabled();
  /**
   Loads from the server `-NitroUIDevServerURL <url>` (or `NITRO_DEV_SERVER_URL`) names, else the last one the app ran
   from (one that never answered is not remembered), else http://127.0.0.1:8081, showing the dev server launcher when
   that fails.
   */
  static void start(DevHostDelegate delegate);
  /**
   `Application.reloadRuntime` and Ctrl+R: downloads the scripts again (from the server `DevBundles.openAfterRestart`
   chose, else the current one) while the current runtime keeps running, then replaces it.
   */
  static void reload();
  /** The host showed the root window: the dev tools (loading indicator, error sheet, menu, shortcuts) move into it. */
  static void windowShown(mux::Controls::Grid host);
  /** The host is exiting: closes the launcher, stops downloads and waits for them. */
  static void shutdown();
  /** At exit, after the host destroyed the runtime: deletes the downloaded scripts it ran. */
  static void deleteScripts();
};

/** The scripts this process downloaded, and how many of them are still on disk (the dev loop test checks 0 at exit). */
struct ScriptStats {
  uint64_t created = 0;
  uint64_t left = 0;
};
ScriptStats scriptStats();

} // namespace margelo::nitro::dev
