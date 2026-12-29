#include "WinHttp.hpp"
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUINetworking/NetworkingDiagnostics.hpp>
#include <algorithm>
#include <atomic>
#include <cctype>
#include <chrono>
#include <condition_variable>
#include <stdexcept>
#include <thread>
#include <vector>

#pragma comment(lib, "winhttp.lib")

namespace margelo::nitro::networking::detail {

std::string lowercase(std::string text) {
  std::transform(text.begin(), text.end(), text.begin(), [](unsigned char c) { return static_cast<char>(c >= 'A' && c <= 'Z' ? c + 32 : c); });
  return text;
}

std::optional<std::string> normalizeUrl(const std::string& url) {
  const size_t schemeEnd = url.find("://");
  if (schemeEnd == std::string::npos || schemeEnd == 0) {
    return std::nullopt;
  }
  for (size_t i = 0; i < schemeEnd; ++i) {
    const unsigned char c = static_cast<unsigned char>(url[i]);
    if (!(std::isalnum(c) || (i > 0 && (c == '+' || c == '-' || c == '.')))) {
      return std::nullopt;
    }
  }
  const size_t authorityStart = schemeEnd + 3;
  const size_t authorityEnd = std::min(url.find_first_of("/?#", authorityStart), url.size());
  const std::string authority = url.substr(authorityStart, authorityEnd - authorityStart);
  const size_t at = authority.rfind('@');
  const std::string hostAndPort = at == std::string::npos ? authority : authority.substr(at + 1);
  if (hostAndPort.empty()) {
    return std::nullopt;
  }
  for (const char ch : authority) {
    const unsigned char c = static_cast<unsigned char>(ch);
    if (c <= 0x20 || c == 0x7f || ch == '<' || ch == '>' || ch == '"' || ch == '\\' || ch == '^' || ch == '`' || ch == '{' ||
        ch == '}' || ch == '|') {
      return std::nullopt;
    }
  }
  std::string host = hostAndPort;
  const bool bracketed = host.front() == '[';
  if (bracketed) {
    const size_t close = host.find(']');
    if (close == std::string::npos || close == 1) {
      return std::nullopt;
    }
    for (size_t i = 1; i < close; ++i) {
      const unsigned char c = static_cast<unsigned char>(host[i]);
      if (!(std::isxdigit(c) || c == ':' || c == '.')) {
        return std::nullopt;
      }
    }
    const std::string rest = host.substr(close + 1);
    if (!rest.empty() && rest.front() != ':') {
      return std::nullopt;
    }
    host = host.substr(0, close + 1);
  } else if (const size_t colon = host.rfind(':'); colon != std::string::npos) {
    host.resize(colon);
  }
  // An IPv6 literal keeps its brackets; any other host has none.
  if (host.empty() || (!bracketed && host.find_first_of("[]") != std::string::npos)) {
    return std::nullopt;
  }
  if (const size_t colon = hostAndPort.rfind(':'); colon != std::string::npos && colon + 1 > host.size()) {
    const std::string port = hostAndPort.substr(colon + 1);
    if (port.size() > 5 || !std::all_of(port.begin(), port.end(), [](unsigned char c) { return std::isdigit(c); }) ||
        (!port.empty() && std::stoul(port) > 65535)) {
      return std::nullopt;
    }
  }
  static constexpr char kHex[] = "0123456789ABCDEF";
  std::string result = url.substr(0, authorityEnd);
  for (size_t i = authorityEnd; i < url.size(); ++i) {
    const unsigned char c = static_cast<unsigned char>(url[i]);
    const bool escape = c <= 0x20 || c >= 0x7f || c == '"' || c == '<' || c == '>' || c == '`' || c == '{' || c == '}' ||
                        c == '|' || c == '\\' || c == '^';
    if (escape) {
      result += '%';
      result += kHex[c >> 4];
      result += kHex[c & 0xf];
    } else {
      result += static_cast<char>(c);
    }
  }
  return result;
}

std::optional<CrackedUrl> crackUrl(const std::wstring& url) {
  URL_COMPONENTS parts{};
  parts.dwStructSize = sizeof(parts);
  parts.dwSchemeLength = static_cast<DWORD>(-1);
  parts.dwHostNameLength = static_cast<DWORD>(-1);
  parts.dwUrlPathLength = static_cast<DWORD>(-1);
  parts.dwExtraInfoLength = static_cast<DWORD>(-1);
  parts.dwUserNameLength = static_cast<DWORD>(-1);
  parts.dwPasswordLength = static_cast<DWORD>(-1);
  if (!WinHttpCrackUrl(url.c_str(), static_cast<DWORD>(url.size()), 0, &parts)) {
    return std::nullopt;
  }
  if (parts.nScheme != INTERNET_SCHEME_HTTP && parts.nScheme != INTERNET_SCHEME_HTTPS) {
    return std::nullopt;
  }
  CrackedUrl result;
  result.host.assign(parts.lpszHostName, parts.dwHostNameLength);
  result.port = parts.nPort;
  result.secure = parts.nScheme == INTERNET_SCHEME_HTTPS;
  result.hasCredentials = parts.dwUserNameLength > 0 || parts.dwPasswordLength > 0;
  result.pathAndQuery = std::wstring(parts.lpszUrlPath, parts.dwUrlPathLength) + std::wstring(parts.lpszExtraInfo, parts.dwExtraInfoLength);
  if (const auto hash = result.pathAndQuery.find(L'#'); hash != std::wstring::npos) {
    result.pathAndQuery.resize(hash);
  }
  if (result.pathAndQuery.empty()) {
    result.pathAndQuery = L"/";
  }
  return result;
}

std::optional<std::wstring> queryString(HINTERNET request, DWORD info) {
  DWORD size = 0;
  WinHttpQueryHeaders(request, info, WINHTTP_HEADER_NAME_BY_INDEX, WINHTTP_NO_OUTPUT_BUFFER, &size, WINHTTP_NO_HEADER_INDEX);
  if (GetLastError() != ERROR_INSUFFICIENT_BUFFER || size == 0) {
    return std::nullopt;
  }
  std::wstring value(size / sizeof(wchar_t), L'\0');
  if (!WinHttpQueryHeaders(request, info, WINHTTP_HEADER_NAME_BY_INDEX, value.data(), &size, WINHTTP_NO_HEADER_INDEX)) {
    return std::nullopt;
  }
  value.resize(size / sizeof(wchar_t));
  return value;
}

std::string errorMessage(DWORD code) {
  switch (code) {
    case ERROR_WINHTTP_TIMEOUT:
      return "The request timed out.";
    case ERROR_WINHTTP_NAME_NOT_RESOLVED:
      return "A server with the specified hostname could not be found.";
    case ERROR_WINHTTP_CANNOT_CONNECT:
      return "Could not connect to the server.";
    case ERROR_WINHTTP_CONNECTION_ERROR:
      return "The network connection was lost.";
    case ERROR_WINHTTP_INVALID_URL:
    case ERROR_WINHTTP_UNRECOGNIZED_SCHEME:
      return "unsupported URL";
    case ERROR_WINHTTP_INVALID_SERVER_RESPONSE:
      return "The server returned an invalid response.";
    case ERROR_WINHTTP_REDIRECT_FAILED:
      return "Too many redirects.";
    case ERROR_WINHTTP_OPERATION_CANCELLED:
      return kCancelledMessage;
    case ERROR_WINHTTP_SECURE_FAILURE:
    case ERROR_WINHTTP_SECURE_CERT_DATE_INVALID:
    case ERROR_WINHTTP_SECURE_CERT_CN_INVALID:
    case ERROR_WINHTTP_SECURE_INVALID_CA:
    case ERROR_WINHTTP_SECURE_CERT_REV_FAILED:
    case ERROR_WINHTTP_SECURE_CERT_REVOKED:
    case ERROR_WINHTTP_SECURE_INVALID_CERT:
    case ERROR_WINHTTP_SECURE_CHANNEL_ERROR:
      // URLSession's wording, with the code that tells a certificate problem from a failed handshake.
      return "An SSL error has occurred and a secure connection to the server cannot be made. (WinHTTP error " + std::to_string(code) + ")";
    case ERROR_WINHTTP_CLIENT_AUTH_CERT_NEEDED:
      return "The server requires a client certificate.";
    default:
      break;
  }
  wchar_t* text = nullptr;
  const DWORD flags = FORMAT_MESSAGE_ALLOCATE_BUFFER | FORMAT_MESSAGE_FROM_SYSTEM | FORMAT_MESSAGE_FROM_HMODULE | FORMAT_MESSAGE_IGNORE_INSERTS;
  const DWORD length = FormatMessageW(flags, GetModuleHandleW(L"winhttp.dll"), code, 0, reinterpret_cast<wchar_t*>(&text), 0, nullptr);
  std::string message = length > 0 ? narrow(std::wstring(text, length)) : std::string();
  if (text != nullptr) {
    LocalFree(text);
  }
  while (!message.empty() && (message.back() == '\n' || message.back() == '\r' || message.back() == ' ')) {
    message.pop_back();
  }
  return (message.empty() ? std::string("The network request failed.") : message) + " (WinHTTP error " + std::to_string(code) + ")";
}

std::exception_ptr networkError(DWORD code) {
  return std::make_exception_ptr(std::runtime_error(errorMessage(code)));
}

std::exception_ptr failure(const std::string& message) {
  return std::make_exception_ptr(std::runtime_error(message));
}

namespace {

  std::atomic<uint32_t> acceptedProtocols{0};
  std::atomic<size_t> requestsOpened{0};
  std::atomic<size_t> requestsRestricted{0};

} // namespace

HINTERNET session() {
  static HINTERNET shared = [] {
    HINTERNET handle = WinHttpOpen(L"NitroUI", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    if (handle == nullptr) {
      return handle;
    }
    // TLS 1.2 and 1.3 only, whatever the system allows: as URLSession (TLS 1.2 minimum) and Cronet. A WinHTTP that does
    // not know TLS 1.3 rejects the set; TLS 1.2 alone then. A session that cannot be restricted at all is not used.
    DWORD protocols = WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_2 | WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_3;
    if (!WinHttpSetOption(handle, WINHTTP_OPTION_SECURE_PROTOCOLS, &protocols, sizeof(protocols))) {
      protocols = WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_2;
      if (!WinHttpSetOption(handle, WINHTTP_OPTION_SECURE_PROTOCOLS, &protocols, sizeof(protocols))) {
        const DWORD error = GetLastError();
        WinHttpCloseHandle(handle);
        SetLastError(error);
        return static_cast<HINTERNET>(nullptr);
      }
    }
    acceptedProtocols = protocols;
    DWORD http2 = WINHTTP_PROTOCOL_FLAG_HTTP2;
    WinHttpSetOption(handle, WINHTTP_OPTION_ENABLE_HTTP_PROTOCOL, &http2, sizeof(http2));
    DWORD decompression = WINHTTP_DECOMPRESSION_FLAG_ALL;
    WinHttpSetOption(handle, WINHTTP_OPTION_DECOMPRESSION, &decompression, sizeof(decompression));
    return handle;
  }();
  return shared;
}

HINTERNET openRequest(HINTERNET connect, const wchar_t* verb, const wchar_t* path, DWORD flags) {
  HINTERNET request = WinHttpOpenRequest(connect, verb, path, nullptr, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, flags);
  if (request != nullptr) {
    ++requestsOpened;
  }
  return request;
}

DWORD restrictRequest(HINTERNET request, DWORD alsoDisable) {
  DWORD policy = WINHTTP_AUTOLOGON_SECURITY_LEVEL_HIGH;
  DWORD features = WINHTTP_DISABLE_AUTHENTICATION | alsoDisable;
  if (!WinHttpSetOption(request, WINHTTP_OPTION_AUTOLOGON_POLICY, &policy, sizeof(policy)) ||
      !WinHttpSetOption(request, WINHTTP_OPTION_DISABLE_FEATURE, &features, sizeof(features))) {
    return GetLastError();
  }
  ++requestsRestricted;
  return ERROR_SUCCESS;
}

// ------------------------------------------------------------------------------------------- AbortableHandle
AbortableHandle::~AbortableHandle() {
  close();
}

void AbortableHandle::reset(HINTERNET handle) {
  close();
  std::scoped_lock lock(_mutex);
  _closedByAbort = false;
  if (_aborted) {
    if (handle != nullptr) {
      WinHttpCloseHandle(handle);
    }
    return;
  }
  _handle = handle;
}

bool AbortableHandle::run(const std::function<BOOL(HINTERNET)>& call) {
  HINTERNET handle = nullptr;
  {
    std::scoped_lock lock(_mutex);
    if (_aborted || _handle == nullptr) {
      return false;
    }
    _inCall = true;
    handle = _handle;
  }
  const BOOL succeeded = call(handle);
  const DWORD error = GetLastError();
  {
    std::scoped_lock lock(_mutex);
    _inCall = false;
  }
  SetLastError(error);
  return succeeded != FALSE;
}

void AbortableHandle::close() {
  std::scoped_lock lock(_mutex);
  if (_handle != nullptr && !_closedByAbort) {
    WinHttpCloseHandle(_handle);
  }
  _handle = nullptr;
}

void AbortableHandle::abort() {
  std::scoped_lock lock(_mutex);
  _aborted = true;
  if (_inCall && _handle != nullptr && !_closedByAbort) {
    // The worker is blocked in a call on this handle: closing it makes the call return with an error.
    WinHttpCloseHandle(_handle);
    _closedByAbort = true;
  }
}

bool AbortableHandle::aborted() const {
  std::scoped_lock lock(_mutex);
  return _aborted;
}

HINTERNET AbortableHandle::get() const {
  std::scoped_lock lock(_mutex);
  return _closedByAbort ? nullptr : _handle;
}

// ------------------------------------------------------------------------------------------- workers
namespace {

  struct Registry {
    std::mutex mutex;
    std::condition_variable idle;
    size_t workers = 0;
    std::vector<std::weak_ptr<Abortable>> tracked;
    /** A runtime is being torn down: new work is refused until the host's queue runs again (see `track`). */
    bool refusing = false;
  };

  Registry& registry() {
    static Registry* shared = new Registry();  // Never destroyed: detached workers may still finish during exit.
    return *shared;
  }

  void teardown() {
    auto& shared = registry();
    std::vector<std::shared_ptr<Abortable>> live;
    {
      std::scoped_lock lock(shared.mutex);
      // From here until the host destroyed the runtime, anything it still starts (from a finalizer, a closing window)
      // would not be cancelled: refuse it. The host destroys the runtime before its queue runs again, and a reload
      // launches the next runtime from a later queue task, which this one precedes. At the exit the queue stops, and
      // new work stays refused.
      shared.refusing = true;
      nitro::windows::enqueueOnUIThread([] {
        auto& state = registry();
        std::scoped_lock lock(state.mutex);
        state.refusing = false;
      });
      for (const auto& weak : shared.tracked) {
        if (auto work = weak.lock()) {
          live.push_back(std::move(work));
        }
      }
      shared.tracked.clear();
    }
    for (const auto& work : live) {
      work->abortForTeardown();
    }
    live.clear();
    // Aborting unblocks every WinHTTP call, so the workers end quickly; bounded in case one does not.
    std::unique_lock lock(shared.mutex);
    shared.idle.wait_for(lock, std::chrono::seconds(5), [&] { return shared.workers == 0; });
  }

  void installTeardownHook() {
    static std::once_flag once;
    std::call_once(once, [] { nitro::windows::addRuntimeTeardownHook(teardown); });
  }

} // namespace

void startWorker(std::function<void()> work) {
  installTeardownHook();
  auto& shared = registry();
  {
    std::scoped_lock lock(shared.mutex);
    ++shared.workers;
  }
  std::thread([work = std::move(work)]() mutable {
    SetThreadDescription(GetCurrentThread(), L"NitroUI Networking");
    try {
      work();
    } catch (...) {
      // Workers settle their own promises; nothing may escape the thread.
    }
    work = nullptr;
    auto& shared = registry();
    std::scoped_lock lock(shared.mutex);
    --shared.workers;
    shared.idle.notify_all();
  }).detach();
}

bool track(const std::shared_ptr<Abortable>& work) {
  installTeardownHook();
  auto& shared = registry();
  std::scoped_lock lock(shared.mutex);
  if (shared.refusing) {
    return false;
  }
  std::erase_if(shared.tracked, [](const std::weak_ptr<Abortable>& weak) { return weak.expired(); });
  shared.tracked.push_back(work);
  return true;
}

} // namespace margelo::nitro::networking::detail

namespace margelo::nitro::networking::diagnostics {

size_t runningWorkers() {
  auto& shared = detail::registry();
  std::scoped_lock lock(shared.mutex);
  return shared.workers;
}

uint32_t secureProtocols() {
  return detail::acceptedProtocols.load();
}

RequestPolicyStats requestPolicyStats() {
  return RequestPolicyStats{detail::requestsOpened.load(), detail::requestsRestricted.load()};
}

} // namespace margelo::nitro::networking::diagnostics
