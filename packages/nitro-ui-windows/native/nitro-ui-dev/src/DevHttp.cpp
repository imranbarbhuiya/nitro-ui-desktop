#include "DevHttp.hpp"
#include "WinHttp.hpp"

#include <NitroWindows/Prelude.h>
#include <algorithm>
#include <cctype>
#include <chrono>
#include <condition_variable>
#include <fstream>
#include <memory>
#include <mutex>
#include <string_view>
#include <thread>
#include <vector>

namespace margelo::nitro::dev {

namespace net = margelo::nitro::networking::detail;

namespace {

std::atomic<uint64_t> requestsOpened{0};
std::atomic<uint64_t> requestsRestricted{0};
std::atomic<uint64_t> downloadsSuperseded{0};

/** The workers and the requests they have open, which `stopWorkers` aborts. */
struct Workers {
  std::mutex mutex;
  std::condition_variable idle;
  size_t running = 0;
  bool stopping = false;
  bool refusedForTest = false;
  std::vector<std::weak_ptr<net::AbortableHandle>> handles;
};

Workers& workers() {
  static auto* shared = new Workers();
  return *shared;
}

/** Registers `handle` for `stopWorkers`; false when already stopping (the request must not start). */
bool watch(const std::shared_ptr<net::AbortableHandle>& handle) {
  auto& state = workers();
  std::scoped_lock lock(state.mutex);
  if (state.stopping) {
    return false;
  }
  std::erase_if(state.handles, [](const auto& weak) { return weak.expired(); });
  state.handles.push_back(handle);
  return true;
}

bool isUnreachable(DWORD error) {
  switch (error) {
    case ERROR_WINHTTP_TIMEOUT:
    case ERROR_WINHTTP_NAME_NOT_RESOLVED:
    case ERROR_WINHTTP_CANNOT_CONNECT:
    case ERROR_WINHTTP_CONNECTION_ERROR:
      return true;
    default:
      return false;
  }
}

/** A response header, or empty when it is missing. */
std::wstring header(HINTERNET request, DWORD query) {
  DWORD size = 0;
  WinHttpQueryHeaders(request, query, WINHTTP_HEADER_NAME_BY_INDEX, WINHTTP_NO_OUTPUT_BUFFER, &size, WINHTTP_NO_HEADER_INDEX);
  if (GetLastError() != ERROR_INSUFFICIENT_BUFFER) {
    return {};
  }
  std::wstring value(size / sizeof(wchar_t), L'\0');
  if (!WinHttpQueryHeaders(request, query, WINHTTP_HEADER_NAME_BY_INDEX, value.data(), &size, WINHTTP_NO_HEADER_INDEX)) {
    return {};
  }
  value.resize(size / sizeof(wchar_t));
  return value;
}

struct ParsedURL {
  std::wstring host;
  INTERNET_PORT port = 0;
  std::wstring pathAndQuery;
  bool secure = false;
};

std::optional<ParsedURL> parse(const std::string& url) {
  const auto normalized = net::normalizeUrl(url);
  if (!normalized.has_value()) {
    return std::nullopt;
  }
  const std::wstring wide = net::widen(*normalized);
  URL_COMPONENTS parts{};
  parts.dwStructSize = sizeof(parts);
  parts.dwSchemeLength = static_cast<DWORD>(-1);
  parts.dwHostNameLength = static_cast<DWORD>(-1);
  parts.dwUrlPathLength = static_cast<DWORD>(-1);
  parts.dwExtraInfoLength = static_cast<DWORD>(-1);
  if (!WinHttpCrackUrl(wide.c_str(), static_cast<DWORD>(wide.size()), 0, &parts)) {
    return std::nullopt;
  }
  if (parts.nScheme != INTERNET_SCHEME_HTTP && parts.nScheme != INTERNET_SCHEME_HTTPS) {
    return std::nullopt;
  }
  ParsedURL parsed;
  parsed.host.assign(parts.lpszHostName, parts.dwHostNameLength);
  parsed.port = parts.nPort;
  parsed.secure = parts.nScheme == INTERNET_SCHEME_HTTPS;
  parsed.pathAndQuery.assign(parts.lpszUrlPath, parts.dwUrlPathLength);
  if (parts.lpszExtraInfo != nullptr) {
    // The query, without a fragment.
    std::wstring extra(parts.lpszExtraInfo, parts.dwExtraInfoLength);
    parsed.pathAndQuery += extra.substr(0, extra.find(L'#'));
  }
  if (parsed.pathAndQuery.empty()) {
    parsed.pathAndQuery = L"/";
  }
  if (parsed.host.empty()) {
    return std::nullopt;
  }
  return parsed;
}

/**
 Sends one request and hands each chunk of the body to `sink` (which returns false to stop). The connection and the
 request are closed here, or by `stopWorkers` while a call blocks.
 */
HttpResult send(const std::string& url, const wchar_t* verb, const std::string* body, const std::wstring& headers, uint32_t timeoutMs,
                uint64_t maxBytes, const std::function<bool(const char*, size_t)>& sink, Cancellation* cancellation = nullptr) {
  HttpResult result;
  const auto parsed = parse(url);
  if (!parsed.has_value()) {
    result.error = "Not an http or https URL: " + url;
    return result;
  }
  HINTERNET session = net::session();
  if (session == nullptr) {
    result.error = net::errorMessage(GetLastError());
    return result;
  }
  auto connect = std::make_shared<net::AbortableHandle>();
  auto request = std::make_shared<net::AbortableHandle>();
  if (!watch(connect) || !watch(request)) {
    result.error = "The app is exiting.";
    return result;
  }
  const auto abortedMessage = [cancellation] {
    return cancellation != nullptr && cancellation->cancelled() ? std::string("Superseded by a newer load.") : std::string("The app is exiting.");
  };
  if (cancellation != nullptr) {
    const bool open = cancellation->onCancel([weakConnect = std::weak_ptr(connect), weakRequest = std::weak_ptr(request)] {
      for (const auto& weak : {weakConnect, weakRequest}) {
        if (const auto handle = weak.lock()) {
          handle->abort();
        }
      }
    });
    if (!open) {
      result.error = abortedMessage();
      return result;
    }
  }
  connect->reset(WinHttpConnect(session, parsed->host.c_str(), parsed->port, 0));
  if (connect->get() == nullptr) {
    result.error = connect->aborted() ? abortedMessage() : net::errorMessage(GetLastError());
    return result;
  }
  HINTERNET handle = net::openRequest(connect->get(), verb, parsed->pathAndQuery.c_str(), WINHTTP_FLAG_REFRESH | (parsed->secure ? WINHTTP_FLAG_SECURE : 0));
  if (handle != nullptr) {
    ++requestsOpened;
  }
  request->reset(handle);
  if (request->get() == nullptr) {
    result.error = request->aborted() ? abortedMessage() : net::errorMessage(GetLastError());
    return result;
  }
  // Never the user's Windows credentials, and no redirects: a dev server answers where it was asked.
  if (const DWORD error = net::restrictRequest(request->get(), WINHTTP_DISABLE_REDIRECTS); error != ERROR_SUCCESS) {
    result.error = net::errorMessage(error);
    return result;
  }
  ++requestsRestricted;
  const int timeout = static_cast<int>(timeoutMs);
  // Each step, the response's headers included: this sets WINHTTP_OPTION_RECEIVE_RESPONSE_TIMEOUT (90 s by default) as
  // well as the receive timeout (measured with WinHttpQueryOption).
  WinHttpSetTimeouts(request->get(), timeout, timeout, timeout, timeout);
  const bool sent = request->run([&](HINTERNET handle) {
    return WinHttpSendRequest(handle, headers.empty() ? WINHTTP_NO_ADDITIONAL_HEADERS : headers.c_str(), headers.empty() ? 0 : static_cast<DWORD>(-1),
                              body == nullptr ? WINHTTP_NO_REQUEST_DATA : const_cast<char*>(body->data()),
                              body == nullptr ? 0 : static_cast<DWORD>(body->size()), body == nullptr ? 0 : static_cast<DWORD>(body->size()), 0);
  }) && request->run([](HINTERNET handle) { return WinHttpReceiveResponse(handle, nullptr); });
  if (!sent) {
    const DWORD error = GetLastError();
    result.unreachable = !request->aborted() && isUnreachable(error);
    result.error = request->aborted() ? abortedMessage() : net::errorMessage(error);
    return result;
  }
  DWORD status = 0;
  DWORD statusSize = sizeof(status);
  WinHttpQueryHeaders(request->get(), WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_HEADER_NAME_BY_INDEX, &status, &statusSize,
                      WINHTTP_NO_HEADER_INDEX);
  result.etag = winrt::to_string(header(request->get(), WINHTTP_QUERY_ETAG));
  if (result.etag.starts_with("W/")) {
    result.etag.erase(0, 2);
  }
  std::erase(result.etag, '"');
  std::vector<char> buffer(256 * 1024);
  uint64_t total = 0;
  for (;;) {
    DWORD read = 0;
    if (!request->run([&](HINTERNET handle) { return WinHttpReadData(handle, buffer.data(), static_cast<DWORD>(buffer.size()), &read); })) {
      result.error = request->aborted() ? abortedMessage() : net::errorMessage(GetLastError());
      return result;
    }
    if (read == 0) {
      break;
    }
    total += read;
    if (total > maxBytes) {
      result.error = "The response is larger than " + std::to_string(maxBytes / (1024 * 1024)) + " MB.";
      return result;
    }
    if (!sink(buffer.data(), read)) {
      result.error = "Could not save the response.";
      return result;
    }
  }
  result.status = static_cast<int>(status);
  return result;
}

/**
 A host as `run` takes it (validHost in runApp.ts): a name of ASCII letters, digits, '-', '.' and '_', or an IPv6
 address in brackets. A name whose last label is a number is an IPv4 address to `new URL` (`8081` is 0.0.31.145, `127.1`
 is 127.0.0.1) and to Windows: only four decimal numbers of 0 to 255, which both read the same, are taken.
 */
bool validHost(const std::string& host) {
  const auto all = [](std::string_view text, auto test) { return !text.empty() && std::all_of(text.begin(), text.end(), test); };
  const auto digit = [](char c) { return c >= '0' && c <= '9'; };
  if (host.starts_with('[')) {
    return host.size() > 2 && host.back() == ']' &&
           all(std::string_view(host).substr(1, host.size() - 2), [](char c) { return std::isxdigit(static_cast<unsigned char>(c)) || c == ':' || c == '.'; });
  }
  if (!all(host, [&](char c) { return std::isalnum(static_cast<unsigned char>(c)) || c == '-' || c == '.' || c == '_'; })) {
    return false;
  }
  std::string_view name = host;
  if (name.ends_with('.')) {
    name.remove_suffix(1);
  }
  const std::string_view last = name.substr(name.find_last_of('.') == std::string_view::npos ? 0 : name.find_last_of('.') + 1);
  const bool hex = last.size() >= 2 && last[0] == '0' && (last[1] == 'x' || last[1] == 'X') &&
                   std::all_of(last.begin() + 2, last.end(), [](char c) { return std::isxdigit(static_cast<unsigned char>(c)) != 0; });
  if (!all(last, digit) && !hex) {
    return true;
  }
  // Four decimal numbers of 0 to 255, without leading zeros (`010` is octal to `new URL`).
  std::string_view rest = host;
  for (int part = 0; part < 4; ++part) {
    const size_t dot = rest.find('.');
    const std::string_view number = part < 3 ? rest.substr(0, dot) : rest;
    if ((part < 3 && dot == std::string_view::npos) || !all(number, digit) || number.size() > 3 || (number.size() > 1 && number[0] == '0') ||
        std::stoi(std::string(number)) > 255) {
      return false;
    }
    rest = part < 3 ? rest.substr(dot + 1) : std::string_view();
  }
  return true;
}

/** A host the way an address names one (a name, an IPv4 address or an IPv6 address in brackets), maybe with a port. */
bool plainAuthority(std::string_view text) {
  const auto ascii = [](char c, auto test) { return static_cast<unsigned char>(c) < 0x80 && test(static_cast<unsigned char>(c)) != 0; };
  size_t end = 0;
  if (text.starts_with('[')) {
    end = text.find(']');
    if (end == std::string_view::npos || end == 1 ||
        !std::all_of(text.begin() + 1, text.begin() + static_cast<std::ptrdiff_t>(end), [&](char c) { return ascii(c, ::isxdigit) || c == ':' || c == '.'; })) {
      return false;
    }
    ++end;
  } else {
    while (end < text.size() && (ascii(text[end], ::isalnum) || text[end] == '.' || text[end] == '_' || text[end] == '-')) {
      ++end;
    }
    if (end == 0) {
      return false;
    }
  }
  if (end == text.size()) {
    return true;
  }
  const std::string_view port = text.substr(end + 1);
  return text[end] == ':' && !port.empty() && port.size() <= 5 && std::all_of(port.begin(), port.end(), [](char c) { return c >= '0' && c <= '9'; });
}

/**
 What redactedServerURL hides of `input`: [from, to) becomes `***`. `afterHost` when the last `@` follows a plain host and
 port and a `/`, `?` or `#`: then everything after that delimiter goes. nullopt when there is no `@` to hide around. A
 `%40` counts as an `@` (`marker` is its length): serverURL stores an `@` in the path as one, and in
 `http://admin:1234/secret@host` the path is a password.
 */
struct Hidden {
  size_t from = 0;
  size_t to = 0;
  size_t marker = 1;
  bool afterHost = false;
};

std::optional<Hidden> hiddenPart(const std::string& input) {
  // Only http:// and https:// are a scheme here, as in redactServerURL (runApp.ts): in `admin://secret/x@host` the word
  // before `://` is a user name, and the password starts at the `//`.
  const std::string head = net::lowercase(input.substr(0, 8));
  size_t start = head.starts_with("https://") ? 8 : head.starts_with("http://") ? 7 : 0;
  if (start == 0 && input.starts_with("//")) {
    start = 2;
  }
  const size_t sign = input.rfind('@');
  const size_t encoded = input.rfind("%40");
  // The later of the two; npos (the largest size_t) only when there is neither.
  const bool isEncoded = encoded != std::string::npos && (sign == std::string::npos || encoded > sign);
  const size_t at = isEncoded ? encoded : sign;
  if (at == std::string::npos || at < start) {
    return std::nullopt;
  }
  const size_t delimiter = input.find_first_of("/?#", start);
  if (delimiter != std::string::npos && delimiter < at && plainAuthority(std::string_view(input).substr(start, delimiter - start))) {
    return Hidden{delimiter + 1, input.size(), 1, true};
  }
  return Hidden{start, at, isEncoded ? size_t{3} : size_t{1}, false};
}

} // namespace

std::string redactedServerURL(const std::string& input) {
  const auto hidden = hiddenPart(input);
  return hidden.has_value() ? input.substr(0, hidden->from) + "***" + input.substr(hidden->to) : input;
}

std::string serverURLWithoutUserInfo(const std::string& input) {
  const auto hidden = hiddenPart(input);
  if (!hidden.has_value()) {
    return input;
  }
  // After a host: up to it, without the delimiter. Otherwise without the user info and its `@` (or `%40`).
  return hidden->afterHost ? input.substr(0, hidden->from - 1) : input.substr(0, hidden->from) + input.substr(hidden->to + hidden->marker);
}

std::optional<std::string> serverURL(const std::string& input) {
  std::string trimmed = input;
  const auto first = trimmed.find_first_not_of(" \t\r\n");
  if (first == std::string::npos) {
    return std::nullopt;
  }
  trimmed = trimmed.substr(first, trimmed.find_last_not_of(" \t\r\n") - first + 1);
  if (trimmed.find("://") == std::string::npos) {
    trimmed = "http://" + trimmed;
  }
  const auto schemeEnd = trimmed.find("://");
  const std::string scheme = net::lowercase(trimmed.substr(0, schemeEnd));
  if (scheme != "http" && scheme != "https") {
    return std::nullopt;
  }
  // The bundle cache and the dev server compare the scheme as written, so it is stored in lower case.
  trimmed = scheme + trimmed.substr(schemeEnd);
  // A server address, not a page: no query or fragment (the scripts' paths are joined to it), and no user name or
  // password (`http://127.0.0.1:8081@other.host` is other.host).
  if (trimmed.find_first_of("?#") != std::string::npos) {
    return std::nullopt;
  }
  const size_t authority = schemeEnd + 3;
  const size_t authorityEnd = trimmed.find('/', authority);
  const std::string hostAndPort = trimmed.substr(authority, authorityEnd == std::string::npos ? std::string::npos : authorityEnd - authority);
  if (hostAndPort.find('@') != std::string::npos) {
    return std::nullopt;
  }
  // As `run` reads it (parseServerURL in runApp.ts): no backslash, space or control character anywhere, and a host with
  // at most a port of 1 to 5 digits, not more than 65535. WinHttpCrackUrl alone takes `http:///app` or `http:\\host`.
  if (std::any_of(trimmed.begin(), trimmed.end(), [](char c) { return c == '\\' || static_cast<unsigned char>(c) <= ' ' || c == 0x7f; })) {
    return std::nullopt;
  }
  const size_t portColon = hostAndPort.starts_with('[') ? hostAndPort.find(']') + 1 : hostAndPort.find(':');
  const std::string host = hostAndPort.substr(0, portColon);
  const std::string port = portColon == std::string::npos || portColon > hostAndPort.size() ? std::string() : hostAndPort.substr(portColon);
  const bool bracketed = host.size() > 2 && host.front() == '[' && host.back() == ']';
  if (host.empty() || (!bracketed && host.find_first_of(":[]") != std::string::npos) || (bracketed && host.find_first_of("[]", 1) != host.size() - 1) ||
      !validHost(host)) {
    return std::nullopt;
  }
  if (!port.empty()) {
    const std::string digits = port.substr(1);
    if (port.front() != ':' || digits.empty() || digits.size() > 5 || !std::all_of(digits.begin(), digits.end(), [](char c) { return c >= '0' && c <= '9'; }) ||
        std::stoul(digits) > 65535) {
      return std::nullopt;
    }
  }
  const auto parsed = parse(trimmed);
  if (!parsed.has_value()) {
    return std::nullopt;
  }
  // Without a trailing slash, so paths join the same way however the server was typed.
  while (trimmed.size() > scheme.size() + 3 && trimmed.back() == '/') {
    trimmed.pop_back();
  }
  // An `@` in the path as `%40`, which a server reads the same: the address is stored, passed and copied in one form.
  // redactedServerURL takes a `%40` for an `@`, so messages still hide what follows the host when the path may be a
  // password (`http://admin:1234/secret@host:7000`).
  if (authorityEnd != std::string::npos) {
    std::string path;
    for (const char c : std::string_view(trimmed).substr(authorityEnd)) {
      path += c == '@' ? std::string("%40") : std::string(1, c);
    }
    trimmed = trimmed.substr(0, authorityEnd) + path;
  }
  return trimmed;
}

std::string joinURL(const std::string& serverURL, const std::string& path) {
  std::string base = serverURL;
  while (!base.empty() && base.back() == '/') {
    base.pop_back();
  }
  return base + (path.starts_with('/') ? path : "/" + path);
}

HttpResult download(const std::string& url, const std::filesystem::path& file, uint32_t timeoutMs, uint64_t maxBytes, Cancellation* cancellation) {
  std::error_code ignored;
  std::filesystem::create_directories(file.parent_path(), ignored);
  std::ofstream out(file, std::ios::binary | std::ios::trunc);
  if (!out) {
    HttpResult result;
    result.error = "Could not write " + file.filename().string() + ".";
    return result;
  }
  auto result = send(url, L"GET", nullptr, L"Cache-Control: no-cache\r\n", timeoutMs, maxBytes, [&](const char* data, size_t size) {
    out.write(data, static_cast<std::streamsize>(size));
    return static_cast<bool>(out);
  }, cancellation);
  out.close();
  if (cancellation != nullptr && cancellation->cancelled() && result.status == 0) {
    ++downloadsSuperseded;
  }
  if (!out && result.error.empty()) {
    result.status = 0;
    result.error = "Could not write " + file.filename().string() + ".";
  }
  return result;
}

HttpResult get(const std::string& url, const std::string& headers, std::string& response, uint32_t timeoutMs, uint64_t maxBytes,
               Cancellation* cancellation) {
  response.clear();
  return send(url, L"GET", nullptr, net::widen(headers), timeoutMs, maxBytes, [&](const char* data, size_t size) {
    response.append(data, size);
    return true;
  }, cancellation);
}

HttpResult post(const std::string& url, const std::string& contentType, const std::string& body, std::string& response, uint32_t timeoutMs,
                uint64_t maxBytes) {
  response.clear();
  const std::wstring headers = L"Content-Type: " + net::widen(contentType) + L"\r\n";
  return send(url, L"POST", &body, headers, timeoutMs, maxBytes, [&](const char* data, size_t size) {
    response.append(data, size);
    return true;
  });
}

void Cancellation::cancel() {
  std::vector<std::function<void()>> aborts;
  {
    std::scoped_lock lock(_mutex);
    if (_cancelled) {
      return;
    }
    _cancelled = true;
    aborts.swap(_aborts);
  }
  for (const auto& abort : aborts) {
    abort();
  }
}

bool Cancellation::cancelled() const {
  std::scoped_lock lock(_mutex);
  return _cancelled;
}

bool Cancellation::onCancel(std::function<void()> abort) {
  std::scoped_lock lock(_mutex);
  if (_cancelled) {
    return false;
  }
  _aborts.push_back(std::move(abort));
  return true;
}

void refuseWorkersForTest(bool refuse) {
  auto& state = workers();
  std::scoped_lock lock(state.mutex);
  state.refusedForTest = refuse;
}

bool runWorker(std::function<void()> work) {
  auto& state = workers();
  {
    std::scoped_lock lock(state.mutex);
    if (state.stopping || state.refusedForTest) {
      return false;
    }
    ++state.running;
  }
  const auto finished = [] {
    auto& state = workers();
    std::scoped_lock lock(state.mutex);
    --state.running;
    state.idle.notify_all();
  };
  try {
    std::thread([work = std::move(work), finished] {
      SetThreadDescription(GetCurrentThread(), L"NitroUI dev request");
      try {
        work();
      } catch (...) {
        // A worker reports through the result it hands to the UI thread; nothing may escape the thread.
      }
      finished();
    }).detach();
  } catch (...) {
    // No thread: nothing runs, and the exit does not wait for it.
    finished();
    return false;
  }
  return true;
}

void stopWorkers() {
  auto& state = workers();
  std::vector<std::shared_ptr<net::AbortableHandle>> open;
  {
    std::scoped_lock lock(state.mutex);
    state.stopping = true;
    for (const auto& weak : state.handles) {
      if (auto handle = weak.lock()) {
        open.push_back(handle);
      }
    }
    state.handles.clear();
  }
  for (const auto& handle : open) {
    handle->abort();
  }
  std::unique_lock lock(state.mutex);
  state.idle.wait_for(lock, std::chrono::seconds(5), [&] { return state.running == 0; });
}

HttpStats httpStats() {
  auto& state = workers();
  std::scoped_lock lock(state.mutex);
  return {requestsOpened.load(), requestsRestricted.load(), state.running, downloadsSuperseded.load()};
}

} // namespace margelo::nitro::dev
