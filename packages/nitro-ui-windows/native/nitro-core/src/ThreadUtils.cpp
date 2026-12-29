#include <NitroModules/ThreadUtils.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroModules/detail/UIThreadDispatcher.hpp>
#include <NitroWindows/Utf8.hpp>
#include <string>
#include <windows.h>

namespace margelo::nitro {

std::string ThreadUtils::getThreadName() {
  PWSTR description = nullptr;
  if (SUCCEEDED(GetThreadDescription(GetCurrentThread(), &description)) && description != nullptr) {
    std::string name = windows::narrow(description);
    LocalFree(description);
    if (!name.empty()) {
      return name;
    }
  }
  if (isUIThread()) {
    return "Main Thread";
  }
  return "Thread #" + std::to_string(GetCurrentThreadId());
}

void ThreadUtils::setThreadName(const std::string& name) {
  SetThreadDescription(GetCurrentThread(), windows::widen(name).c_str());
}

bool ThreadUtils::isUIThread() {
  const uint32_t uiThread = windows::uiThreadId();
  return uiThread != 0 && uiThread == GetCurrentThreadId();
}

std::shared_ptr<Dispatcher> ThreadUtils::createUIThreadDispatcher() {
  return std::make_shared<detail::UIThreadDispatcher>();
}

} // namespace margelo::nitro
