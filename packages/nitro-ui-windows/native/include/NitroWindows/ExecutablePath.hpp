#pragma once

#include <NitroWindows/Prelude.h>
#include <filesystem>
#include <string>

namespace margelo::nitro::windows {

/** The full path of the running executable, however long. */
inline std::filesystem::path executablePath() {
  std::wstring path(MAX_PATH, L'\0');
  for (;;) {
    const DWORD length = GetModuleFileNameW(nullptr, path.data(), static_cast<DWORD>(path.size()));
    if (length < path.size()) {
      path.resize(length);
      return path;
    }
    path.resize(path.size() * 2);
  }
}

} // namespace margelo::nitro::windows
