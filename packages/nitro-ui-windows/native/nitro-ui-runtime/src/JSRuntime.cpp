#include "MappedFileBuffer.hpp"
#include "NitroUIDispatcher.hpp"
#include <NitroModules/InstallNitro.hpp>
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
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
  // Same as upstream.
  auto config = ::hermes::vm::RuntimeConfig::Builder()
                    .withES6BlockScoping(true)
                    .withES6Proxy(true)
                    .withIntl(true)
                    .withEnableGenerator(true)
                    .withEnableAsyncGenerators(true)
                    .withMicrotaskQueue(true)
                    .build();
  return facebook::hermes::makeHermesRuntime(config);
}

/**
 As upstream's JSErrorText.hpp: an error's stack already starts with its name and message, so it is the whole text. A
 thrown value that isn't an error has no stack.
 */
static jsi::JSError withStackAsText(jsi::Runtime& runtime, const jsi::JSError& error) {
  const jsi::Value& value = error.value();
  std::string text = error.getMessage();
  if (value.isObject()) {
    jsi::Value stack = value.getObject(runtime).getProperty(runtime, "stack");
    if (stack.isString()) text = stack.getString(runtime).utf8(runtime);
  }
  return jsi::JSError(text, runtime, jsi::Value(runtime, value));
}

JSRuntime::JSRuntime(const std::function<void()>& registerHybridClasses)
    : _runtime(createHermesRuntime()), _dispatcher(std::make_shared<NitroUIDispatcher>(*_runtime)),
      _pendingStaticFramework(registeredStaticFramework) {
  try {
    _dispatcher->withJSEntry(*_runtime, [&] {
      nitro::layout::installHermesBindings(*_runtime);
      nitro::install(*_runtime, _dispatcher);
      nitroui::UncaughtErrorReporter::install(*_runtime);
    });
    static std::once_flag registrationFlag;
    std::call_once(registrationFlag, registerHybridClasses);
  } catch (...) {
    _dispatcher->invalidate();
    throw;
  }
  // Windows tells top-level windows only, shown or not.
  static const wchar_t* const timeWindowClass = [] {
    WNDCLASSW description{};
    description.lpfnWndProc = timeWindowProc;
    description.hInstance = GetModuleHandleW(nullptr);
    description.lpszClassName = L"NitroUITimeZone";
    RegisterClassW(&description);
    return description.lpszClassName;
  }();
  _timeWindow = CreateWindowExW(0, timeWindowClass, L"", WS_POPUP, 0, 0, 0, 0, nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
  if (_timeWindow != nullptr) SetWindowLongPtrW(_timeWindow, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(this));
}

LRESULT CALLBACK JSRuntime::timeWindowProc(HWND window, UINT message, WPARAM wParam, LPARAM lParam) {
  // Hermes remembers the time zone's offsets, and the C runtime the time zone.
  if (auto* self = reinterpret_cast<JSRuntime*>(GetWindowLongPtrW(window, GWLP_USERDATA)); self != nullptr && message == WM_TIMECHANGE) {
    self->_runtime->resetTimezoneCache();
  }
  return DefWindowProcW(window, message, wParam, lParam);
}

JSRuntime::~JSRuntime() {
  if (_timeWindow != nullptr) DestroyWindow(_timeWindow);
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
  if (_staticFrameworkError != nullptr) {
    std::rethrow_exception(_staticFrameworkError);
  }
  try {
    _runtime->evaluateSHUnit(_pendingStaticFramework);
    _pendingStaticFramework = nullptr;
  } catch (...) {
    // A unit can leave partially initialized modules behind if its top-level code throws.
    _staticFrameworkError = std::current_exception();
    throw;
  }
}

std::string JSRuntime::runFile(const std::string& filePath, const std::string& sourceURL) {
  auto buffer = std::make_shared<MappedFileBuffer>(filePath);
  return _dispatcher->withJSEntry(*_runtime, [&] {
    try {
      installStaticFramework();
      jsi::Value result = _runtime->evaluateJavaScript(buffer, sourceURL);
      return result.toString(*_runtime).utf8(*_runtime);
    } catch (const jsi::JSError& error) {
      throw withStackAsText(*_runtime, error);
    }
  });
}

} // namespace margelo::nitro::runtime
