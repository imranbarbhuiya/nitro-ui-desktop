#pragma once

#include <exception>
#include <functional>
#include <hermes/hermes.h>
#include <jsi/jsi.h>
#include <memory>
#include <string>
#include <windows.h>

struct SHUnit;

namespace margelo::nitro::runtime {

class NitroUIDispatcher;

/**
 Windows counterpart of `nitro-ui-runtime/Sources/NitroUIRuntimeCoreCxx/JSRuntime.cpp`.
 Plain C++ (no Swift Result wrapping): errors propagate as exceptions.
 Create, use and destroy it on the UI thread registered with `nitro::windows::registerUIThread`.
 */
class JSRuntime {
public:
  /** `registerHybridClasses` runs once per process, like the `std::call_once` block upstream. */
  explicit JSRuntime(const std::function<void()>& registerHybridClasses);
  JSRuntime(const JSRuntime&) = delete;
  JSRuntime& operator=(const JSRuntime&) = delete;
  ~JSRuntime();

  /** Evaluates a JS source or Hermes bytecode file and returns the completion value as a string. */
  std::string runFile(const std::string& filePath, const std::string& sourceURL);

  /**
   Replaces the release framework unit evaluated before the first file. The one compiled into the executable registers
   itself (`NitroUIRegisterStaticFramework`); `nullptr` skips it, for a bundle that carries the framework.
   */
  void setStaticFramework(SHUnit* (*createUnit)());

  /** Whether a release framework unit registered itself (then the bundle is main.hbc). */
  static bool hasStaticFramework();

  facebook::hermes::HermesRuntime& runtime() {
    return *_runtime;
  }
  const std::shared_ptr<NitroUIDispatcher>& dispatcher() const {
    return _dispatcher;
  }

private:
  void installStaticFramework();
  /** Hears of the user changing Windows' time zone or clock. */
  static LRESULT CALLBACK timeWindowProc(HWND window, UINT message, WPARAM wParam, LPARAM lParam);

  std::unique_ptr<facebook::hermes::HermesRuntime> _runtime;
  std::shared_ptr<NitroUIDispatcher> _dispatcher;
  SHUnit* (*_pendingStaticFramework)() = nullptr;
  std::exception_ptr _staticFrameworkError;
  HWND _timeWindow = nullptr;
};

} // namespace margelo::nitro::runtime
