#pragma once

#include <NitroWindows/Prelude.h>
#include <string>
#include <string_view>

namespace margelo::nitro::windows {

/** UTF-8 as UTF-16. Bytes that are not valid UTF-8 become U+FFFD. */
inline std::wstring widen(std::string_view text) {
  if (text.empty()) {
    return {};
  }
  const int length = MultiByteToWideChar(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), nullptr, 0);
  std::wstring result(static_cast<size_t>(length), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), result.data(), length);
  return result;
}

/** UTF-16 as UTF-8. An unpaired surrogate becomes U+FFFD. */
inline std::string narrow(std::wstring_view text) {
  if (text.empty()) {
    return {};
  }
  const int length = WideCharToMultiByte(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), nullptr, 0, nullptr, nullptr);
  std::string result(static_cast<size_t>(length), '\0');
  WideCharToMultiByte(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), result.data(), length, nullptr, nullptr);
  return result;
}

} // namespace margelo::nitro::windows
