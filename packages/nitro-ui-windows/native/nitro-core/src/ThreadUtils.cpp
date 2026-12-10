#include <NitroModules/ThreadUtils.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroModules/detail/UIThreadDispatcher.hpp>
#include <string>
#include <windows.h>

namespace margelo::nitro {

namespace {
  std::string narrow(const wchar_t* text) {
    const int length = WideCharToMultiByte(CP_UTF8, 0, text, -1, nullptr, 0, nullptr, nullptr);
    if (length <= 1) {
      return {};
    }
    std::string result(static_cast<size_t>(length - 1), '\0');
    WideCharToMultiByte(CP_UTF8, 0, text, -1, result.data(), length, nullptr, nullptr);
    return result;
  }

  std::wstring widen(const std::string& text) {
    const int length = MultiByteToWideChar(CP_UTF8, 0, text.c_str(), -1, nullptr, 0);
    if (length <= 1) {
      return {};
    }
    std::wstring result(static_cast<size_t>(length - 1), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, text.c_str(), -1, result.data(), length);
    return result;
  }
} // namespace

std::string ThreadUtils::getThreadName() {
  PWSTR description = nullptr;
  if (SUCCEEDED(GetThreadDescription(GetCurrentThread(), &description)) && description != nullptr) {
    std::string name = narrow(description);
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
  SetThreadDescription(GetCurrentThread(), widen(name).c_str());
}

bool ThreadUtils::isUIThread() {
  const uint32_t uiThread = windows::uiThreadId();
  return uiThread != 0 && uiThread == GetCurrentThreadId();
}

std::shared_ptr<Dispatcher> ThreadUtils::createUIThreadDispatcher() {
  return std::make_shared<detail::UIThreadDispatcher>();
}

} // namespace margelo::nitro
