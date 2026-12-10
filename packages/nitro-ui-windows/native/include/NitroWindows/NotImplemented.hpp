#pragma once

#include <stdexcept>
#include <string>

namespace margelo::nitro::windows {

/**
 Thrown by every member of a spec class that has no Windows implementation yet. The generated stubs call it with
 `"<Class>.<member>"`, so JS sees `Error: <Class>.<member> is not implemented on Windows yet`.
 */
[[noreturn]] inline void notImplemented(const char* what) {
  throw std::runtime_error(std::string(what) + " is not implemented on Windows yet");
}

} // namespace margelo::nitro::windows
