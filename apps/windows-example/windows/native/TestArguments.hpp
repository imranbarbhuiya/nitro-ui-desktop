#pragma once

// The example's test switches are environment variables (NITRO_WINDOWS_SELF_TEST and the rest). A process that an
// installed MSIX starts gets none of its launcher's environment, so the example also takes them as launch arguments,
// `--nitro-test-env NAME=VALUE` (NITRO_WINDOWS_* names only), applied once, before the first of them is read.

#include <Windows.h>
#include <stdlib.h>
#include <string>

namespace nitro_example {

inline void applyTestArguments() {
  static const bool applied = [] {
    // The CRT sets __wargv before C++ static initializers run, which read these.
    for (int index = 1; __wargv != nullptr && index + 1 < __argc; ++index) {
      if (std::wstring(__wargv[index]) != L"--nitro-test-env") {
        continue;
      }
      const std::wstring setting = __wargv[++index];
      const auto equals = setting.find(L'=');
      if (equals != std::wstring::npos && setting.rfind(L"NITRO_WINDOWS_", 0) == 0) {
        SetEnvironmentVariableW(setting.substr(0, equals).c_str(), setting.substr(equals + 1).c_str());
      }
    }
    return true;
  }();
  (void)applied;
}

/** The environment variable `name` (set by a launch argument too), or empty. */
inline std::wstring env(const wchar_t* name) {
  applyTestArguments();
  const DWORD length = GetEnvironmentVariableW(name, nullptr, 0);
  if (length == 0) {
    return {};
  }
  std::wstring value(length, L'\0');
  value.resize(GetEnvironmentVariableW(name, value.data(), length));
  return value;
}

} // namespace nitro_example
