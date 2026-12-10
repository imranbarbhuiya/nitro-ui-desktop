#include <NitroWindows/Prelude.h>
#include <NitroLinks/HybridLinking.hpp>
#include <algorithm>
#include <array>
#include <cctype>
#include <cstdio>
#include <shellapi.h>
#include <stdexcept>
#include <string_view>
#include <thread>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.System.h>

namespace margelo::nitro::links {

namespace {

std::wstring widen(const std::string& text) {
  if (text.empty()) {
    return {};
  }
  const int length = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text.data(), static_cast<int>(text.size()), nullptr, 0);
  if (length <= 0) {
    throw std::invalid_argument("The URL is not valid UTF-8.");
  }
  std::wstring result(static_cast<size_t>(length), L'\0');
  MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text.data(), static_cast<int>(text.size()), result.data(), length);
  return result;
}

std::string env(const wchar_t* name) {
  wchar_t buffer[256];
  const DWORD length = GetEnvironmentVariableW(name, buffer, static_cast<DWORD>(std::size(buffer)));
  return length > 0 && length < std::size(buffer) ? winrt::to_string(std::wstring_view(buffer, length)) : std::string();
}

/**
 The lowercased scheme of `url` per RFC 3986 (an ASCII letter, then ASCII letters, digits, `+`, `-` or `.`, then `:`), or
 empty when it has none. Single letters are not schemes here: `C:\...` is a drive path.
 */
std::string schemeOf(const std::string& url) {
  const auto colon = url.find(':');
  if (colon == std::string::npos || colon < 2 || !std::isalpha(static_cast<unsigned char>(url[0]))) {
    return {};
  }
  std::string scheme;
  for (size_t index = 0; index < colon; ++index) {
    const auto c = static_cast<unsigned char>(url[index]);
    if (c >= 0x80 || (!std::isalnum(c) && c != '+' && c != '-' && c != '.')) {
      return {};
    }
    scheme += static_cast<char>(std::tolower(c));
  }
  return scheme;
}

/**
 Schemes Windows hands to system tools that can run code or reach file shares: search (`search-ms:`, `search:`), the
 support diagnostic tool (`ms-msdt:`), Office's command handler (`ms-officecmd:`), compiled help (`its:`, `ms-its:`,
 `mk:`) and Help and Support (`hcp:`).
 */
constexpr std::array<std::string_view, 8> kDangerousSchemes = {"search-ms", "search", "ms-msdt", "ms-officecmd", "its", "ms-its", "mk", "hcp"};

/** The schemes an elevated app opens, through the shell: the browser and the mail client. */
constexpr std::array<std::string_view, 3> kShellSchemes = {"http", "https", "mailto"};

std::string refusal(const std::string& url) {
  // Whitespace and control characters (a NUL included) are not part of a URL, and shells and handlers split or cut at
  // them.
  if (std::any_of(url.begin(), url.end(), [](char c) { return static_cast<unsigned char>(c) <= 0x20 || c == 0x7f; })) {
    return "Linking.openURL does not open URLs with spaces or control characters. Percent-encode them.";
  }
  const auto scheme = schemeOf(url);
  if (scheme.empty()) {
    return url + " has no scheme. Pass an absolute URL such as https://example.com.";
  }
  if (scheme == "file") {
    return "Linking.openURL does not open file URLs (" + url + "). Use DesktopShell.openPath from nitro-ui-desktop to open files.";
  }
  if (scheme == "shell") {
    return "Linking.openURL does not open shell: URLs (" + url + ").";
  }
  if (std::find(kDangerousSchemes.begin(), kDangerousSchemes.end(), scheme) != kDangerousSchemes.end()) {
    return "Linking.openURL does not open " + scheme + ": URLs (" + url + "): Windows opens them with system tools that can run code.";
  }
  return {};
}

bool processIsElevated() {
  HANDLE token = nullptr;
  if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token)) {
    return false;
  }
  TOKEN_ELEVATION elevation{};
  DWORD size = 0;
  const bool elevated = GetTokenInformation(token, TokenElevation, &elevation, sizeof(elevation), &size) && elevation.TokenIsElevated != 0;
  CloseHandle(token);
  return elevated;
}

std::exception_ptr failure(const std::string& message) {
  return std::make_exception_ptr(std::runtime_error(message));
}

/**
 ShellExecuteEx on its own STA thread (its documentation asks for one, with OLE1 DDE off), with the parsed URI's
 canonical form: a raw string could carry quotes into the handler's command line. No UI: a scheme without a handler
 fails instead of asking which app to use.
 */
void openWithShell(Promise<void> promise, std::string url, std::wstring canonical) {
  std::thread([promise = std::move(promise), url = std::move(url), canonical = std::move(canonical)] {
    const HRESULT apartment = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
    SHELLEXECUTEINFOW info{};
    info.cbSize = sizeof(info);
    info.fMask = SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI;
    info.lpVerb = L"open";
    info.lpFile = canonical.c_str();
    info.nShow = SW_SHOWNORMAL;
    const bool opened = ShellExecuteExW(&info) != FALSE;
    const DWORD error = opened ? ERROR_SUCCESS : GetLastError();
    if (SUCCEEDED(apartment)) {
      CoUninitialize();
    }
    if (opened) {
      promise.resolve();
    } else {
      promise.reject(failure("No app could open " + url + " (error " + std::to_string(error) + ")."));
    }
  }).detach();
}

/**
 The URI as the shell gets it: Uri.AbsoluteUri keeps a `"` as it is, and the handler's command line quotes the URL as
 `"%1"`, so a quote would end the argument there. Quotes (and, defensively, spaces and control characters, which
 `refusal` already keeps out) are percent-encoded.
 */
std::wstring shellArgument(const winrt::Windows::Foundation::Uri& uri) {
  std::wstring result;
  for (const wchar_t c : uri.AbsoluteUri()) {
    if (c == L'"' || c <= L' ' || c == 0x7f) {
      wchar_t escaped[4];
      std::swprintf(escaped, std::size(escaped), L"%%%02X", static_cast<unsigned>(c));
      result += escaped;
    } else {
      result += c;
    }
  }
  return result;
}

std::string hex(int32_t code) {
  char buffer[16];
  std::snprintf(buffer, sizeof(buffer), "0x%08lx", static_cast<unsigned long>(code));
  return buffer;
}

} // namespace

std::string HybridLinking::refusalFor(const std::string& url) {
  return refusal(url);
}

Promise<void> HybridLinking::openURL(const std::string& url) {
  auto promise = Promise<void>::pending();
  try {
    if (const auto reason = refusal(url); !reason.empty()) {
      throw std::invalid_argument(reason);
    }
    winrt::Windows::Foundation::Uri uri{nullptr};
    try {
      uri = winrt::Windows::Foundation::Uri(widen(url));
    } catch (const winrt::hresult_error&) {
      throw std::invalid_argument(url + " is not a valid URL.");
    }

    // Windows.System.Launcher is not for elevated processes (a terminal run as administrator, a hosted CI runner), so an
    // elevated one opens through the shell instead, for web and mail URLs only. Deciding up front means a launch the
    // launcher canceled or refused never falls back to the shell. NITRO_WINDOWS_LINKING_SHELL_SCHEME=<scheme>, a
    // test hook, takes the shell path without elevation and allows that one extra scheme.
    const auto testScheme = env(L"NITRO_WINDOWS_LINKING_SHELL_SCHEME");
    if (!testScheme.empty() || processIsElevated()) {
      const auto scheme = schemeOf(url);
      const bool allowed = std::find(kShellSchemes.begin(), kShellSchemes.end(), scheme) != kShellSchemes.end() || (!testScheme.empty() && scheme == testScheme);
      if (!allowed) {
        throw std::invalid_argument("An elevated app opens only http, https and mailto URLs with Linking.openURL (" + url + ").");
      }
      openWithShell(promise, url, shellArgument(uri));
      return promise;
    }

    winrt::Windows::Foundation::IAsyncOperation<bool> launch{nullptr};
    try {
      launch = winrt::Windows::System::Launcher::LaunchUriAsync(uri);
    } catch (const winrt::hresult_error& error) {
      throw std::runtime_error("Windows could not open " + url + " (" + hex(error.code()) + ").");
    }
    // No fallback from here: a canceled launch, or one the launcher refused, must not open the URL another way.
    launch.Completed([promise, url](auto const& operation, winrt::Windows::Foundation::AsyncStatus status) {
      using winrt::Windows::Foundation::AsyncStatus;
      try {
        if (status == AsyncStatus::Completed) {
          if (operation.GetResults()) {
            promise.resolve();
          } else {
            promise.reject(failure("No app could open " + url + "."));
          }
        } else if (status == AsyncStatus::Canceled) {
          promise.reject(failure("Opening " + url + " was canceled."));
        } else {
          promise.reject(failure("Windows could not open " + url + " (" + hex(operation.ErrorCode()) + ")."));
        }
      } catch (...) {
        promise.reject(std::current_exception());
      }
    });
  } catch (...) {
    promise.reject(std::current_exception());
  }
  return promise;
}

} // namespace margelo::nitro::links
