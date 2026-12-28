#pragma once

#include <stdexcept>
#include <string>

namespace margelo::nitro::windows {

/**
 Thrown by every member of a spec class that has no Windows implementation. The generated stubs call it with
 `"<Class>.<member>"`, so JS sees `Error: <Class>.<member> has no Windows implementation`.
 */
[[noreturn]] inline void notImplemented(const char* what) {
  throw std::runtime_error(std::string(what) + " has no Windows implementation");
}

} // namespace margelo::nitro::windows
