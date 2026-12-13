// `example.ExitProbe`, for the dev loop test's exit mode (scripts/devLoopTest.ts). NITRO_WINDOWS_EXIT_PROBE is
// "<code> [where]", and the app calls `AppHost::exit(code)` there:
//   top      (the default) the bundle's top level (src/exitProbe.ts), from inside a JS call, before the root window
//            exists, as an app's single-instance check would;
//   throw    the same, and the bundle then throws;
//   root     inside the root callback (`Application.registerRoot`), which goes on to make its window;
//   started  an onStarted hook, before the bundle runs;
//   reload   the bundle's top level asks for a reload, and a task the old runtime's teardown queued exits while the
//            next runtime's launch waits in the queue;
//   hook     the same reload, and a runtime teardown hook exits from inside the reload's teardown, with the root
//            window still there;
//   hookthrow the same, and a teardown hook added after the exiting one throws: the exit's code stands;
//   hookfail the same as hook, with the reload sent to a loopback port nothing listens on (DevBundles.openAfterRestart):
//            the download fails, and the dev loader's teardown of the running app runs the hook (dev server only);
//   launched an onLaunched hook, once the root window shows.
// Without the variable it does nothing. Debug builds only (NITRO_WINDOWS_DEV_TOOLS): a Release build has no probe, and
// src/exitProbe.ts does nothing there.
#if defined(NITRO_WINDOWS_DEV_TOOLS)
#include <NitroModules/HybridClass.hpp>
#include <NitroModules/HybridClassRegistry.hpp>
#include <NitroModules/HybridObject.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUIDev/HybridDevBundles.hpp>
#include <NitroWindows/AppHost.hpp>

#include <cstdio>
#include <cstdlib>
#include <stdexcept>
#include <string>
#include <utility>

namespace {

/** NITRO_WINDOWS_EXIT_PROBE, or empty. */
std::wstring probeVariable() {
  wchar_t value[32]{};
  const DWORD length = GetEnvironmentVariableW(L"NITRO_WINDOWS_EXIT_PROBE", value, 32);
  return length == 0 || length >= 32 ? std::wstring() : std::wstring(value, length);
}

class ExitProbe final : public margelo::nitro::HybridObject {
public:
  struct Class {
    using Base = margelo::nitro::HybridObject::Class;
    static constexpr const char* name = "ExitProbe";
    static const std::shared_ptr<const margelo::nitro::HybridClass>& get();
  };

  ExitProbe() : HybridObject() {}

  const std::shared_ptr<const margelo::nitro::HybridClass>& getHybridClass() override {
    return Class::get();
  }

  /** The exit code NITRO_WINDOWS_EXIT_PROBE asks for, or 0 for none. */
  static double requestedCode() {
    return static_cast<double>(_wtoi(probeVariable().c_str()));
  }

  /** Where the variable asks the app to exit: "top" unless it names a place after the code. */
  static std::string requestedWhere() {
    const std::wstring value = probeVariable();
    const size_t space = value.find(L' ');
    if (space == std::wstring::npos) {
      return "top";
    }
    std::string where;
    for (const wchar_t character : value.substr(space + 1)) {
      where.push_back(static_cast<char>(character));
    }
    return where;
  }

  static void exit(double code) {
    std::printf("NITRO_EXIT_PROBE exit(%d) from a JS call, before the root window\n", static_cast<int>(code));
    std::fflush(stdout);
    margelo::nitro::windows::AppHost::exit(static_cast<int>(code));
    std::printf("NITRO_EXIT_PROBE AppHost::exit returned\n");
    std::fflush(stdout);
  }

  /**
   The next runtime teardown (the reload the bundle asks for next) queues a task that exits: it runs after the reload
   returned, while the next runtime's launch waits in the queue at a lower priority. False, and a line saying so, in a
   bundle that runs again after that: it asks for no reload.
   */
  static bool exitAtReloadTeardown(double code) {
    if (armed()) {
      std::printf("NITRO_EXIT_PROBE the bundle ran again after the exit\n");
      std::fflush(stdout);
      return false;
    }
    armed() = true;
    margelo::nitro::windows::addRuntimeTeardownHook([code = static_cast<int>(code), queued = false]() mutable {
      if (std::exchange(queued, true)) {
        return;
      }
      margelo::nitro::windows::enqueueOnUIThread([code] {
        std::printf("NITRO_EXIT_PROBE exit(%d) from a task the reload's teardown queued\n", code);
        std::fflush(stdout);
        margelo::nitro::windows::AppHost::exit(code);
      });
    });
    return true;
  }

  /**
   The next runtime teardown (the reload the bundle asks for next) exits from inside its teardown hook, while the root
   window is still there. False, and a line saying so, in a bundle that runs again after that.
   */
  static bool exitInReloadTeardown(double code) {
    if (armed()) {
      std::printf("NITRO_EXIT_PROBE the bundle ran again after the exit\n");
      std::fflush(stdout);
      return false;
    }
    armed() = true;
    margelo::nitro::windows::addRuntimeTeardownHook([code = static_cast<int>(code), called = false]() mutable {
      if (std::exchange(called, true)) {
        return;
      }
      std::printf("NITRO_EXIT_PROBE exit(%d) from the reload's teardown hook\n", code);
      std::fflush(stdout);
      margelo::nitro::windows::AppHost::exit(code);
    });
    return true;
  }

  /**
   As exitInReloadTeardown, and a teardown hook added after the exiting one throws (the host reports and swallows it):
   the exit's code must stand.
   */
  static bool exitInReloadTeardownThenThrow(double code) {
    if (!exitInReloadTeardown(code)) {
      return false;
    }
    margelo::nitro::windows::addRuntimeTeardownHook([thrown = false]() mutable {
      if (std::exchange(thrown, true)) {
        return;
      }
      std::printf("NITRO_EXIT_PROBE a later teardown hook throws\n");
      std::fflush(stdout);
      throw std::runtime_error("[exitProbe] a teardown hook after the exit throws");
    });
    return true;
  }

  /**
   As exitInReloadTeardown, and the reload goes to a loopback port nothing listens on: its download fails, and the dev
   loader tears the running app down to show the error, which runs the hook. Port 1 on 127.0.0.1: a refused connection,
   nothing leaves the PC.
   */
  static bool exitInFailedReloadTeardown(double code) {
    if (!exitInReloadTeardown(code)) {
      return false;
    }
    margelo::nitro::dev::HybridDevBundles::openAfterRestart("http://127.0.0.1:1", false);
    std::printf("NITRO_EXIT_PROBE the reload goes to a server that is not there\n");
    std::fflush(stdout);
    return true;
  }

private:
  static bool& armed() {
    static bool value = false;
    return value;
  }
};

const std::shared_ptr<const margelo::nitro::HybridClass>& ExitProbe::Class::get() {
  static const auto hybridClass = margelo::nitro::HybridClass::create<Class>([](margelo::nitro::HybridClass& clazz) {
    clazz.registerStaticHybridMethod("requestedCode", &ExitProbe::requestedCode);
    clazz.registerStaticHybridMethod("requestedWhere", &ExitProbe::requestedWhere);
    clazz.registerStaticHybridMethod("exit", &ExitProbe::exit);
    clazz.registerStaticHybridMethod("exitAtReloadTeardown", &ExitProbe::exitAtReloadTeardown);
    clazz.registerStaticHybridMethod("exitInReloadTeardown", &ExitProbe::exitInReloadTeardown);
    clazz.registerStaticHybridMethod("exitInReloadTeardownThenThrow", &ExitProbe::exitInReloadTeardownThenThrow);
    clazz.registerStaticHybridMethod("exitInFailedReloadTeardown", &ExitProbe::exitInFailedReloadTeardown);
  });
  return hybridClass;
}

const bool registered = [] {
  margelo::nitro::windows::AppHost::onStarted([] {
    margelo::nitro::HybridClassRegistry::registerHybridClass("example.ExitProbe", ExitProbe::Class::get());
    const int code = static_cast<int>(ExitProbe::requestedCode());
    if (code != 0 && ExitProbe::requestedWhere() == "started") {
      std::printf("NITRO_EXIT_PROBE exit(%d) from an onStarted hook\n", code);
      std::fflush(stdout);
      margelo::nitro::windows::AppHost::exit(code);
    }
  });
  margelo::nitro::windows::AppHost::onLaunched([] {
    const int code = static_cast<int>(ExitProbe::requestedCode());
    if (code != 0 && ExitProbe::requestedWhere() == "launched") {
      std::printf("NITRO_EXIT_PROBE exit(%d) from an onLaunched hook\n", code);
      std::fflush(stdout);
      margelo::nitro::windows::AppHost::exit(code);
    }
  });
  return true;
}();

} // namespace
#endif
