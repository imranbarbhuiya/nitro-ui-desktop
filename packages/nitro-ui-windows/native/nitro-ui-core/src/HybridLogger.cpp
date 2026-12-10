#include <NitroUICore/HybridLogger.hpp>
#include <cstdio>
#include <windows.h>

namespace margelo::nitro::core {
namespace {
  void write(const char* level, const std::string& message) {
    const std::string line = std::string("[NitroUI ") + level + "] " + message + "\n";
    OutputDebugStringA(line.c_str());
    std::fputs(line.c_str(), stderr);
    std::fflush(stderr);
  }
} // namespace
void HybridLogger::debug(const std::string& message) {
  write("debug", message);
}
void HybridLogger::info(const std::string& message) {
  write("info", message);
}
void HybridLogger::warn(const std::string& message) {
  write("warn", message);
}
void HybridLogger::error(const std::string& message) {
  write("error", message);
}
} // namespace margelo::nitro::core
