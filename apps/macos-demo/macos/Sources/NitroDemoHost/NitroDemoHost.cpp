#include "NitroDemoHost.h"
#include <NitroModules/HybridClass.hpp>
#include <NitroModules/HybridClassRegistry.hpp>
#include <NitroModules/HybridObject.hpp>
#include <NitroModules/JSIConverter.hpp>
#include <cstdlib>
#include <mutex>
#include <string_view>
#include <vector>

namespace {

NitroDemoListMetricsProvider gListMetricsProvider = nullptr;
NitroDemoShowAboutHandler gShowAboutHandler = nullptr;
NitroDemoWindowSizeProvider gWindowSizeProvider = nullptr;

class DemoLabHost final : public margelo::nitro::HybridObject {
public:
  struct Class {
    using Base = margelo::nitro::HybridObject::Class;
    static constexpr const char* name = "DemoLabHost";
    static const std::shared_ptr<const margelo::nitro::HybridClass>& get();
  };

  DemoLabHost() : HybridObject() {}

  const std::shared_ptr<const margelo::nitro::HybridClass>& getHybridClass() override {
    return Class::get();
  }

  static std::vector<double> getListMetrics() {
    NitroDemoListMetricsC m{};
    if (gListMetricsProvider != nullptr) {
      m = gListMetricsProvider();
    }
    return {
      static_cast<double>(m.totalItems),
      static_cast<double>(m.activeCells),
      static_cast<double>(m.pooledCells),
      static_cast<double>(m.liveCells),
      m.scrollOffsetY,
      m.maxScrollOffsetY,
      static_cast<double>(m.firstVisibleRow),
      static_cast<double>(m.lastVisibleRow),
    };
  }

  static std::vector<double> getWindowSize() {
    double w = 0;
    double h = 0;
    if (gWindowSizeProvider != nullptr) {
      gWindowSizeProvider(&w, &h);
    }
    return { w, h };
  }

  static void showAboutPanel() {
    if (gShowAboutHandler != nullptr) {
      gShowAboutHandler();
    }
  }

  // Whether the autopilot will save captures instead of playing the tour (see DemoAutopilot.swift).
  static bool isCaptureRun() {
    const char* autopilot = std::getenv("NITRO_DEMO_AUTOPILOT");
    const char* directory = std::getenv("NITRO_DEMO_CAPTURE_DIR");
    return autopilot != nullptr && std::string_view(autopilot) == "1" && directory != nullptr && directory[0] != '\0';
  }
};

const std::shared_ptr<const margelo::nitro::HybridClass>& DemoLabHost::Class::get() {
  static const auto hybridClass = margelo::nitro::HybridClass::create<Class>([](margelo::nitro::HybridClass& clazz) {
    clazz.registerStaticHybridMethod("getListMetrics", &DemoLabHost::getListMetrics);
    clazz.registerStaticHybridMethod("getWindowSize", &DemoLabHost::getWindowSize);
    clazz.registerStaticHybridMethod("showAboutPanel", &DemoLabHost::showAboutPanel);
    clazz.registerStaticHybridMethod("isCaptureRun", &DemoLabHost::isCaptureRun);
  });
  return hybridClass;
}

} // namespace

void nitroDemoSetHostCallbacks(
  NitroDemoListMetricsProvider listMetricsProvider,
  NitroDemoShowAboutHandler showAboutHandler,
  NitroDemoWindowSizeProvider windowSizeProvider
) {
  gListMetricsProvider = listMetricsProvider;
  gShowAboutHandler = showAboutHandler;
  gWindowSizeProvider = windowSizeProvider;
}

void nitroDemoRegisterHost(void) {
  static std::once_flag once;
  std::call_once(once, [] {
    margelo::nitro::HybridClassRegistry::registerHybridClass("demo.Host", DemoLabHost::Class::get());
  });
}
