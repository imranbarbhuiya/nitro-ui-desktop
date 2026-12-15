#include <NitroModules/GlobalErrorHandler.hpp>
#include <NitroModules/ThreadUtils.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroModules/detail/UIThreadDispatcher.hpp>
#include <atomic>
#include <memory>
#include <mutex>
#include <stdexcept>
#include <vector>
#include <windows.h>

namespace margelo::nitro::windows {

namespace {
  std::atomic<uint32_t> registeredThreadId{0};
  std::mutex enqueueMutex;
  std::shared_ptr<const UIThreadEnqueue> registeredEnqueue;
  std::mutex teardownMutex;
  std::vector<std::function<void()>> teardownHooks;
} // namespace

void registerUIThread(UIThreadEnqueue enqueue) {
  std::scoped_lock lock(enqueueMutex);
  registeredEnqueue = std::make_shared<const UIThreadEnqueue>(std::move(enqueue));
  registeredThreadId = GetCurrentThreadId();
}

uint32_t uiThreadId() noexcept {
  return registeredThreadId.load();
}

bool enqueueOnUIThread(std::function<void()>&& task) {
  std::shared_ptr<const UIThreadEnqueue> enqueue;
  {
    std::scoped_lock lock(enqueueMutex);
    enqueue = registeredEnqueue;
  }
  if (enqueue == nullptr) {
    return false;
  }
  return (*enqueue)(std::move(task));
}

void addRuntimeTeardownHook(std::function<void()> hook) {
  std::scoped_lock lock(teardownMutex);
  teardownHooks.push_back(std::move(hook));
}

void runRuntimeTeardownHooks() {
  std::vector<std::function<void()>> hooks;
  {
    std::scoped_lock lock(teardownMutex);
    hooks = teardownHooks;
  }
  for (const auto& hook : hooks) {
    try {
      hook();
    } catch (...) {
      GlobalErrorHandler::reportError(ErrorSource::NativeCallback, std::current_exception());
    }
  }
}

} // namespace margelo::nitro::windows

namespace margelo::nitro::detail {

void UIThreadDispatcher::runSync(std::function<void()>&&) {
  // Same as Apple: synchronous hops to the UI thread are not supported.
  throw std::runtime_error("UIThreadDispatcher::runSync() is not implemented!");
}

void UIThreadDispatcher::runAsync(std::function<void()>&& function) {
  if (!windows::enqueueOnUIThread(std::move(function))) {
    throw std::runtime_error("UIThreadDispatcher::runAsync(): the UI thread queue is not available!");
  }
}

bool UIThreadDispatcher::isOnDispatcher() {
  return ThreadUtils::isUIThread();
}

} // namespace margelo::nitro::detail
