// What the self-test (SelfTest.cpp) and the dev loop test (DevLoopTest.cpp) share.
#pragma once

#include <windows.h>
#include <oleauto.h>
#include <winrt/base.h>

#include <cstdio>
#include <iterator>
#include <string>
#include <string_view>

namespace selftest {

inline std::string format(const char* pattern, auto... values) {
  char buffer[512];
  std::snprintf(buffer, sizeof(buffer), pattern, values...);
  return buffer;
}

inline std::string narrow(BSTR text) {
  if (text == nullptr) {
    return {};
  }
  return winrt::to_string(std::wstring_view(text, SysStringLen(text)));
}

/**
 The child window XAML reads keyboard and mouse messages from (the content island's input site). Posting to it reaches
 only this app's own window: nothing goes to the desktop or another app.
 */
inline HWND inputSite(HWND window) {
  HWND found = nullptr;
  EnumChildWindows(
      window,
      [](HWND child, LPARAM context) -> BOOL {
        wchar_t name[128];
        GetClassNameW(child, name, static_cast<int>(std::size(name)));
        if (std::wstring_view(name).find(L"InputSite") != std::wstring_view::npos) {
          *reinterpret_cast<HWND*>(context) = child;
          return FALSE;
        }
        return TRUE;
      },
      reinterpret_cast<LPARAM>(&found));
  return found;
}

} // namespace selftest
