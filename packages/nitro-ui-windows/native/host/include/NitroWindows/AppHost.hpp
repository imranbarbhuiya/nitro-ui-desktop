#pragma once

#include <functional>
#include <memory>
#include <string>

struct HWND__;

namespace margelo::nitro::renderer {
class HybridWindow;
class WinView;
} // namespace margelo::nitro::renderer
namespace margelo::nitro::runtime {
class JSRuntime;
}

namespace margelo::nitro::windows {

/**
 What the nitro-ui-windows host offers native code compiled into an app (the `.cpp` files in `windows/native/`). Every function runs
 on the UI thread, which is also the JS thread.

 Register from a static initializer in one of the app's sources:

 ```cpp
 static const bool registered = [] {
   margelo::nitro::windows::AppHost::onLaunched([] { ... });
   return true;
 }();
 ```
 */
class AppHost {
public:
  AppHost() = delete;

  /** Runs `hook` after the bundle registered its root and the root window was created and shown. */
  static void onLaunched(std::function<void()> hook);
  /**
   Runs `hook` once the host started, before the first bundle runs: in a Debug build that loads from a dev server,
   before the dev server launcher shows or the bundle downloads.
   */
  static void onStarted(std::function<void()> hook);

  /** The window `registerApp` created, or nullptr before launch and after teardown. */
  static std::shared_ptr<renderer::HybridWindow> rootWindow();
  /** The root view of the root window's view controller, or nullptr. */
  static std::shared_ptr<renderer::WinView> rootView();
  /** The JS runtime, or nullptr before launch and after teardown. */
  static runtime::JSRuntime* runtime();
  /** How many times `Application.reloadRuntime` replaced the runtime (and the root window). */
  static size_t reloadCount();

  /** Runs `task` on the UI thread after `milliseconds`. */
  static void after(double milliseconds, std::function<void()> task);
  /** Renders the root window's content in-process to a PNG at `path`, then calls `done(succeeded)`. */
  static void saveScreenshot(const std::wstring& path, std::function<void(bool succeeded)> done);
  /** The same for any open window of the app. */
  static void saveScreenshot(HWND__* window, const std::wstring& path, std::function<void(bool succeeded)> done);
  /** The view tree with native frames, window frames and Starlight's frames, as JSON (the `dump` test step). */
  static std::string dumpViews();

  /**
   The process exits with `code` after the runtime was torn down. With a root window, the call closes it. Without one
   (from the bundle's top level, the root callback or an onStarted hook, or in a Debug app that shows the dev server
   launcher or a build error), the call returns and the code that called it goes on, JS included, until the current
   task returns; the teardown runs after it, and no window shows meanwhile. An error the bundle throws after the call is
   noted, not reported as a failed launch.
   */
  static void exit(int code);
  /**
   Runs `hook` on the UI thread after the runtime was destroyed and every view released its XAML, just before the
   process exits. `renderer::WinContext::releaseStats()` then has the final counts.
   */
  static void onTornDown(std::function<void()> hook);
  /** Replaces the exit code, such as from an `onTornDown` hook. */
  static void setExitCode(int code);
};

} // namespace margelo::nitro::windows
