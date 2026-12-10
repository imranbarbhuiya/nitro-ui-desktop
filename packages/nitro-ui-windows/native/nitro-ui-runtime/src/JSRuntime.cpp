#include "MappedFileBuffer.hpp"
#include "NitroUIDispatcher.hpp"
#include <NitroModules/InstallNitro.hpp>
#include <NitroUILayout/InstallHermesBindings.hpp>
#include <NitroUIRuntimeWindows/JSRuntime.hpp>
#include <jsi/instrumentation.h>
#include <mutex>

// Release builds compile the framework unit (shermes -emit-c) into the app. Its generated constructor
// (`__attribute__((constructor))`, which clang emits into .CRT$XCU on COFF) registers the unit here.
static SHUnit* (*registeredStaticFramework)() = nullptr;
extern "C" void NitroUIRegisterStaticFramework(SHUnit* (*createUnit)(void)) {
  registeredStaticFramework = createUnit;
}

namespace margelo::nitro::runtime {

namespace jsi = facebook::jsi;

static std::unique_ptr<facebook::hermes::HermesRuntime> createHermesRuntime() {
  // Same as upstream, minus `withIntl(true)`: Intl is compiled out (HERMES_ENABLE_INTL=OFF).
  auto config = ::hermes::vm::RuntimeConfig::Builder()
                    .withES6BlockScoping(true)
                    .withES6Proxy(true)
                    .withEnableGenerator(true)
                    .withEnableAsyncGenerators(true)
                    .withMicrotaskQueue(true)
                    .build();
  return facebook::hermes::makeHermesRuntime(config);
}

JSRuntime::JSRuntime(const std::function<void()>& registerHybridClasses)
    : _runtime(createHermesRuntime()), _dispatcher(std::make_shared<NitroUIDispatcher>(*_runtime)),
      _pendingStaticFramework(registeredStaticFramework) {
  try {
    _dispatcher->withJSEntry(*_runtime, [&] {
      nitro::layout::installHermesBindings(*_runtime);
      nitro::install(*_runtime, _dispatcher);
    });
    static std::once_flag registrationFlag;
    std::call_once(registrationFlag, registerHybridClasses);
  } catch (...) {
    _dispatcher->invalidate();
    throw;
  }
}

JSRuntime::~JSRuntime() {
  if (_dispatcher != nullptr) {
    _dispatcher->invalidate();
  }
}

bool JSRuntime::hasStaticFramework() {
  return registeredStaticFramework != nullptr;
}

void JSRuntime::setStaticFramework(SHUnit* (*createUnit)()) {
  _pendingStaticFramework = createUnit;
}

void JSRuntime::installStaticFramework() {
  if (_pendingStaticFramework == nullptr) {
    return;
  }
  auto createUnit = _pendingStaticFramework;
  _pendingStaticFramework = nullptr;
  _runtime->evaluateSHUnit(createUnit);
}

std::string JSRuntime::runFile(const std::string& filePath, const std::string& sourceURL) {
  auto buffer = std::make_shared<MappedFileBuffer>(filePath);
  return _dispatcher->withJSEntry(*_runtime, [&] {
    installStaticFramework();
    jsi::Value result = _runtime->evaluateJavaScript(buffer, sourceURL);
    return result.toString(*_runtime).utf8(*_runtime);
  });
}

} // namespace margelo::nitro::runtime
