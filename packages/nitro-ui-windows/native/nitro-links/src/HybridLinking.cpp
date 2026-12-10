#include <NitroWindows/Prelude.h>
#include <NitroLinks/HybridLinking.hpp>
#include <algorithm>
#include <cctype>
#include <shellapi.h>
#include <stdexcept>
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

/**
 The lowercased scheme of `url` per RFC 3986 (a letter, then letters, digits, `+`, `-` or `.`, then `:`), or empty when
 it has none. Single letters are not schemes here: `C:\...` is a drive path.
 */
std::string schemeOf(const std::string& url) {
  const auto colon = url.find(':');
  if (colon == std::string::npos || colon < 2 || !std::isalpha(static_cast<unsigned char>(url[0]))) {
    return {};
  }
  std::string scheme;
  for (size_t index = 0; index < colon; ++index) {
    const auto c = static_cast<unsigned char>(url[index]);
    if (!std::isalnum(c) && c != '+' && c != '-' && c != '.') {
      return {};
    }
    scheme += static_cast<char>(std::tolower(c));
  }
  return scheme;
}

/**
 Why `url` must not be opened, or empty. Like macOS, file URLs are refused: through the shell they would run an exe, a
 script or a shortcut, or open a network share. `shell:` URLs (shell folders and commands) are refused for the same
 reason.
 */
std::string refusal(const std::string& url, const std::string& scheme) {
  if (scheme.empty()) {
    return url + " has no scheme. Pass an absolute URL such as https://example.com.";
  }
  if (scheme == "file") {
    return "Linking.openURL does not open file URLs (" + url + "). Use DesktopShell.openPath from nitro-ui-desktop to open files.";
  }
  if (scheme == "shell") {
    return "Linking.openURL does not open shell: URLs (" + url + ").";
  }
  return {};
}

void openWithShell(const std::string& url, const std::wstring& wide) {
  const auto result = reinterpret_cast<INT_PTR>(ShellExecuteW(nullptr, L"open", wide.c_str(), nullptr, nullptr, SW_SHOWNORMAL));
  if (result <= 32) {
    throw std::runtime_error("No app could open " + url + " (ShellExecute error " + std::to_string(result) + ").");
  }
}

} // namespace

std::string HybridLinking::refusalFor(const std::string& url) {
  return refusal(url, schemeOf(url));
}

Promise<void> HybridLinking::openURL(const std::string& url) {
  auto promise = Promise<void>::pending();
  try {
    if (const auto reason = refusalFor(url); !reason.empty()) {
      throw std::invalid_argument(reason);
    }
    const auto wide = widen(url);
    winrt::Windows::Foundation::Uri uri{nullptr};
    try {
      uri = winrt::Windows::Foundation::Uri(wide);
    } catch (const winrt::hresult_error&) {
      throw std::invalid_argument(url + " is not a valid URL.");
    }
    // Launcher also refuses file and other local URIs itself, and works unpackaged. It needs a non-elevated process: an
    // elevated one (a terminal run as administrator) falls back to the shell, behind the same scheme checks.
    winrt::Windows::Foundation::IAsyncOperation<bool> launch{nullptr};
    try {
      launch = winrt::Windows::System::Launcher::LaunchUriAsync(uri);
    } catch (const winrt::hresult_error&) {
      openWithShell(url, wide);
      promise.resolve();
      return promise;
    }
    launch.Completed([promise, url, wide](auto const& operation, winrt::Windows::Foundation::AsyncStatus status) {
      try {
        if (status == winrt::Windows::Foundation::AsyncStatus::Completed && operation.GetResults()) {
          promise.resolve();
        } else if (status == winrt::Windows::Foundation::AsyncStatus::Completed) {
          throw std::runtime_error("No app could open " + url + ".");
        } else {
          // The launch failed instead of finding no app (as it does elevated): the shell gets a try.
          openWithShell(url, wide);
          promise.resolve();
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
