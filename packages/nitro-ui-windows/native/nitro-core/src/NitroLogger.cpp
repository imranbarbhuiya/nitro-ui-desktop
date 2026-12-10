#include <NitroModules/NitroDefines.hpp>
#include <NitroModules/NitroLogger.hpp>
#include <cstdio>
#include <windows.h>

namespace margelo::nitro {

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
  std::string line = std::string("[nitro ") + prefix + "] [" + tag + "] " + message + "\n";
  OutputDebugStringA(line.c_str());
  std::fputs(line.c_str(), stderr);
#endif
}

} // namespace margelo::nitro
