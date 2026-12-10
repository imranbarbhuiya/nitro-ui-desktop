#include <NitroWindows/Prelude.h>
#include <NitroLinks/HybridLinking.hpp>
#include <shellapi.h>
#include <stdexcept>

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

/** `scheme:` with a scheme per RFC 3986, so a bare path or a command line is never handed to the shell. */
bool hasScheme(const std::string& url) {
  const auto colon = url.find(':');
  if (colon == std::string::npos || colon < 2) {
    return false;
  }
  if (!std::isalpha(static_cast<unsigned char>(url[0]))) {
    return false;
  }
  for (size_t index = 1; index < colon; ++index) {
    const auto c = static_cast<unsigned char>(url[index]);
    if (!std::isalnum(c) && c != '+' && c != '-' && c != '.') {
      return false;
    }
  }
  return true;
}

} // namespace

Promise<void> HybridLinking::openURL(const std::string& url) {
  auto promise = Promise<void>::pending();
  try {
    if (!hasScheme(url)) {
      throw std::invalid_argument("Cannot open \"" + url + "\": it is not a URL with a scheme.");
    }
    const auto wide = widen(url);
    const auto result = reinterpret_cast<INT_PTR>(ShellExecuteW(nullptr, L"open", wide.c_str(), nullptr, nullptr, SW_SHOWNORMAL));
    if (result <= 32) {
      throw std::runtime_error("No app can open \"" + url + "\" (ShellExecute error " + std::to_string(result) + ").");
    }
    promise.resolve();
  } catch (...) {
    promise.reject(std::current_exception());
  }
  return promise;
}

} // namespace margelo::nitro::links
