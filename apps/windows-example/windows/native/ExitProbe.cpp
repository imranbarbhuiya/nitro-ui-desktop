// `example.ExitProbe`, for the dev loop test's exit mode (scripts/devLoopTest.ts): with NITRO_WINDOWS_EXIT_PROBE=<code>,
// the bundle's top level (src/exitProbe.ts) calls `AppHost::exit(code)` from inside a JS call, before the root window
// exists, as an app's single-instance check would. Without the variable it does nothing.
#include <NitroModules/HybridClass.hpp>
#include <NitroModules/HybridClassRegistry.hpp>
#include <NitroModules/HybridObject.hpp>
#include <NitroWindows/AppHost.hpp>

#include <cstdio>
#include <cstdlib>
#include <string>

namespace {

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
    wchar_t value[16]{};
    const DWORD length = GetEnvironmentVariableW(L"NITRO_WINDOWS_EXIT_PROBE", value, 16);
    return length == 0 || length >= 16 ? 0 : static_cast<double>(_wtoi(value));
  }

  static void exit(double code) {
    std::printf("NITRO_EXIT_PROBE exit(%d) from a JS call, before the root window\n", static_cast<int>(code));
    std::fflush(stdout);
    margelo::nitro::windows::AppHost::exit(static_cast<int>(code));
    std::printf("NITRO_EXIT_PROBE AppHost::exit returned\n");
    std::fflush(stdout);
  }
};

const std::shared_ptr<const margelo::nitro::HybridClass>& ExitProbe::Class::get() {
  static const auto hybridClass = margelo::nitro::HybridClass::create<Class>([](margelo::nitro::HybridClass& clazz) {
    clazz.registerStaticHybridMethod("requestedCode", &ExitProbe::requestedCode);
    clazz.registerStaticHybridMethod("exit", &ExitProbe::exit);
  });
  return hybridClass;
}

const bool registered = [] {
  margelo::nitro::windows::AppHost::onStarted(
      [] { margelo::nitro::HybridClassRegistry::registerHybridClass("example.ExitProbe", ExitProbe::Class::get()); });
  return true;
}();

} // namespace
