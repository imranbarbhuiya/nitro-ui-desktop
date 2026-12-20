#include <NitroModules/NitroDefines.hpp>
#include <NitroModules/NitroLogger.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <atomic>
#include <cstdio>
#include <cstring>
#include <windows.h>

namespace margelo::nitro {

namespace {
std::atomic<size_t> danglingPromiseCount{0};
std::atomic<size_t> danglingVoidPromiseCount{0};
}

windows::DanglingPromises windows::danglingPromises() noexcept {
  return {danglingPromiseCount.load(), danglingVoidPromiseCount.load()};
}

void Logger::nativeLog([[maybe_unused]] LogLevel level,           //
                       [[maybe_unused]] const char* NON_NULL tag, //
                       [[maybe_unused]] const std::string& message) {
#ifdef NITRO_DEBUG
  const char* prefix = "D";
  switch (level) {
    case LogLevel::Debug:
      prefix = "D";
      break;
    case LogLevel::Info:
      prefix = "I";
      break;
    case LogLevel::Warning:
      prefix = "W";
      break;
    case LogLevel::Error:
      prefix = "E";
      break;
  }
  // Promise.hpp and Promise.cpp: a native promise nothing settled, which a JS caller waits on for ever.
  if (std::strcmp(tag, "Promise") == 0 && message.find("destroyed while") != std::string::npos) {
    ++danglingPromiseCount;
    if (message.starts_with("Promise<void>")) {
      ++danglingVoidPromiseCount;
    }
  }
  std::string line = std::string("[nitro ") + prefix + "] [" + tag + "] " + message + "\n";
  OutputDebugStringA(line.c_str());
  std::fputs(line.c_str(), stderr);
#endif
}

} // namespace margelo::nitro
