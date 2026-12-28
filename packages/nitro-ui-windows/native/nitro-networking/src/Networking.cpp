#include "WinHttp.hpp"
#include <NitroUINetworking/HybridFetchCancellation.hpp>
#include <NitroUINetworking/HybridNetworking.hpp>
#include <NitroUINetworking/HybridResponse.hpp>
#include <NitroUINetworking/NetworkingDiagnostics.hpp>
#include <algorithm>
#include <atomic>
#include <climits>
#include <condition_variable>
#include <filesystem>
#include <objbase.h>
#include <shlwapi.h>
#include <optional>
#include <stdexcept>
#include <utility>
#include <vector>

namespace margelo::nitro::networking {

namespace detail {

  constexpr size_t kStreamBufferLimit = 1024 * 1024;
  constexpr size_t kReadSize = 64 * 1024;
  constexpr int kMaxRedirects = 20;
  /** Several open connections can have been closed at once, so each resend may meet another. */
  constexpr int kMaxResends = 5;
  /** URLSession's default `timeoutIntervalForRequest`: connecting, sending, and each wait for data. */
  constexpr int kTimeoutMilliseconds = 60'000;
  /** The largest body kept whole (a response read as a whole, a FormData file): upstream's Android limit (ResponseBytes.kt). */
  constexpr size_t kMaxBodySize = INT_MAX - 8;
  constexpr const char* kBodyTooLarge = "Response body too large.";

  std::atomic<size_t> liveFetchTasks{0};

  using Header = std::pair<std::string, std::string>;

  struct Part {
    std::string name;
    std::optional<std::string> value;
    std::optional<std::string> fileUri;
    std::optional<std::vector<uint8_t>> bytes;
    std::string fileName;
    std::string mimeType;
  };

  struct RequestData {
    RequestMethod method = RequestMethod::GET;
    std::vector<Header> headers;
    std::optional<std::vector<uint8_t>> body;

    /** The request a redirect with `status` sends: 301/302 turn a POST into a GET and 303 anything but HEAD, without the body. */
    RequestData redirected(int status) const {
      const bool dropBody = ((status == 301 || status == 302) && method == RequestMethod::POST) ||
                            (status == 303 && method != RequestMethod::GET && method != RequestMethod::HEAD);
      if (!dropBody) {
        return *this;
      }
      RequestData next{RequestMethod::GET, {}, std::nullopt};
      for (const auto& header : headers) {
        const auto name = lowercase(header.first);
        if (name != "content-type" && name != "content-encoding" && name != "content-language" && name != "content-location" &&
            name != "content-length") {
          next.headers.push_back(header);
        }
      }
      return next;
    }
  };

  /** Whether sending a request twice does no more than sending it once (RFC 9110, 9.2.1). */
  bool isSafe(RequestMethod method) {
    return method == RequestMethod::GET || method == RequestMethod::HEAD || method == RequestMethod::OPTIONS;
  }

  /** WinHTTP says when a request opens a connection, and nothing when it uses one kept open from an earlier request. */
  void CALLBACK noteConnecting(HINTERNET, DWORD_PTR connecting, DWORD, void*, DWORD) {
    *reinterpret_cast<std::atomic<bool>*>(connecting) = true;
  }

  const wchar_t* methodName(RequestMethod method) {
    switch (method) {
      case RequestMethod::GET:
        return L"GET";
      case RequestMethod::HEAD:
        return L"HEAD";
      case RequestMethod::POST:
        return L"POST";
      case RequestMethod::PUT:
        return L"PUT";
      case RequestMethod::PATCH:
        return L"PATCH";
      case RequestMethod::DELETE:
        return L"DELETE";
      case RequestMethod::OPTIONS:
        return L"OPTIONS";
    }
    return L"GET";
  }

  struct Head {
    double status = 0;
    std::vector<ResponseHeader> entries;
    std::string url;
    bool redirected = false;
  };

  struct Origin {
    std::wstring scheme;
    std::wstring host;
    INTERNET_PORT port = 0;
    bool operator==(const Origin&) const = default;
  };

  struct ParsedUrl {
    Origin origin;
    bool secure = false;
    std::wstring pathAndQuery;
  };

  std::wstring lowercaseWide(std::wstring text) {
    std::transform(text.begin(), text.end(), text.begin(), [](wchar_t c) { return c >= L'A' && c <= L'Z' ? static_cast<wchar_t>(c + 32) : c; });
    return text;
  }

  /** The parts WinHTTP needs of an http or https URL; nullopt for anything else. */
  std::optional<ParsedUrl> parseUrl(const std::wstring& url) {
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
    if (parts.dwUserNameLength > 0 || parts.dwPasswordLength > 0) {
      return std::nullopt;  // credentials in a URL are refused (see HybridNetworking::fetch)
    }
    ParsedUrl result;
    result.secure = parts.nScheme == INTERNET_SCHEME_HTTPS;
    result.origin.scheme = result.secure ? L"https" : L"http";
    result.origin.host = lowercaseWide(std::wstring(parts.lpszHostName, parts.dwHostNameLength));
    result.origin.port = parts.nPort;
    result.pathAndQuery = std::wstring(parts.lpszUrlPath, parts.dwUrlPathLength) + std::wstring(parts.lpszExtraInfo, parts.dwExtraInfoLength);
    if (result.pathAndQuery.empty()) {
      result.pathAndQuery = L"/";
    }
    // A fragment never goes to the server.
    if (const auto hash = result.pathAndQuery.find(L'#'); hash != std::wstring::npos) {
      result.pathAndQuery.resize(hash);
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

  /** The response's header fields in arrival order, names lowercased: each Set-Cookie line is its own entry. */
  std::vector<ResponseHeader> headerEntries(HINTERNET request) {
    std::vector<ResponseHeader> entries;
    const auto raw = queryString(request, WINHTTP_QUERY_RAW_HEADERS_CRLF);
    if (!raw.has_value()) {
      return entries;
    }
    const std::string text = narrow(*raw);
    size_t start = text.find("\r\n");  // after the status line
    while (start != std::string::npos && start + 2 < text.size()) {
      start += 2;
      const size_t end = text.find("\r\n", start);
      const std::string line = text.substr(start, end == std::string::npos ? std::string::npos : end - start);
      start = end;
      const size_t colon = line.find(':');
      if (colon == std::string::npos || colon == 0) {
        continue;
      }
      std::string value = line.substr(colon + 1);
      const size_t first = value.find_first_not_of(" \t");
      const size_t last = value.find_last_not_of(" \t");
      value = first == std::string::npos ? std::string() : value.substr(first, last - first + 1);
      entries.emplace_back(lowercase(line.substr(0, colon)), std::move(value));
    }
    return entries;
  }

  /** `location` resolved against `base`, or empty. */
  std::wstring resolveUrl(const std::wstring& base, const std::wstring& location) {
    try {
      const winrt::Windows::Foundation::Uri baseUri(base);
      return std::wstring(baseUri.CombineUri(location).AbsoluteUri());
    } catch (...) {
      return {};
    }
  }

  /** Whether `name` is an HTTP token (RFC 9110 `tchar`s): no space, tab, separator or control character. */
  bool isToken(const std::string& name) {
    static constexpr std::string_view symbols = "!#$%&'*+-.^_`|~";
    return !name.empty() && std::all_of(name.begin(), name.end(), [](char character) {
      return (character >= '0' && character <= '9') || (character >= 'a' && character <= 'z') || (character >= 'A' && character <= 'Z') ||
             symbols.find(character) != std::string_view::npos;
    });
  }

  /**
   Why a header cannot be sent, or empty: a name that is not a token (`"Host "` would slip past the names WinHTTP owns;
   WinHTTP itself refuses most such names with ERROR_INVALID_PARAMETER), or a value a line break or NUL would split.
   */
  std::string invalidHeader(const std::string& name, const std::string& value) {
    if (!isToken(name) || value.find_first_of(std::string("\r\n\0", 3)) != std::string::npos) {
      return "Invalid HTTP header: \"" + name + "\"";
    }
    return {};
  }

  /** How a WinHTTP step failed: an error code, or a message of its own. */
  struct Failure {
    DWORD code = 0;
    std::string message;
  };

  /** Request headers WinHTTP writes itself from the body and the URL; a value from JS would contradict them. */
  bool platformHeader(const std::string& name) {
    const auto lower = lowercase(name);
    return lower == "content-length" || lower == "transfer-encoding" || lower == "host";
  }

  /**
   A FormData file path the app may read: a full path on a drive (`C:\...`). UNC paths (`\\server\share`, which reach the
   network and send the user's credentials to it) and device paths (`\\.\`, `\\?\`) are refused.
   */
  bool localDrivePath(const std::filesystem::path& path) {
    const auto root = path.root_name().native();
    const bool drive = root.size() == 2 && root[1] == L':' && ((root[0] >= L'A' && root[0] <= L'Z') || (root[0] >= L'a' && root[0] <= L'z'));
    return drive && path.has_root_directory();
  }

  class FetchTask final : public Abortable, public std::enable_shared_from_this<FetchTask> {
  public:
    using HeadPromise = Promise<std::shared_ptr<HybridResponseSpec>>;
    using Body = std::shared_ptr<const std::vector<uint8_t>>;
    using WholeReader = std::function<void(const std::exception_ptr& error, const Body& body)>;

    std::string url;
    RequestData data;
    std::optional<std::vector<Part>> parts;
    bool cookies = true;
    /** Written by the worker before the head resolves, read-only afterwards. */
    Head response;

    FetchTask() {
      ++liveFetchTasks;
    }
    ~FetchTask() override {
      --liveFetchTasks;
    }

    /** The promise of the response head, for `fetch` to return. Before the task starts only. */
    HeadPromise headPromise() const {
      return *_head;
    }

    void run() {
      try {
        exchangeAndRead();
      } catch (...) {
        // Out of memory, or anything else unexpected: the request still settles.
        const auto error = std::current_exception();
        rejectHead(error);
        finish(error);
      }
      _request.close();
      closeConnect();
    }

    /** Stops the request and its body. Reads still pending or made later reject with `message`. Any thread. */
    void cancel(const std::string& message) {
      {
        std::scoped_lock lock(_mutex);
        if (_cancelMessage.empty()) {
          _cancelMessage = message;
        }
        if (_finished && _error == nullptr) {
          // Downloaded already: what has not been read is dropped. Readers handed the body keep their own reference.
          _bytes.clear();
          _body.reset();
          _error = failure(_cancelMessage);
        }
        _drained.notify_all();
      }
      _request.abort();
      rejectHead(failure(message));
    }

    void abortForTeardown() override {
      cancel(kTeardownMessage);
    }

    void readWhole(WholeReader done) {
      std::unique_lock lock(_mutex);
      if (_mode == Mode::Stream) {
        lock.unlock();
        done(failure("The response body is being streamed."), {});
        return;
      }
      _mode = Mode::Bulk;
      if (_finished) {
        const auto error = _error;
        const auto body = wholeBody();
        lock.unlock();
        // Every whole read resolves with the same bytes: upstream's JS Response refuses a second read, and its clone()
        // reads the native body once per clone.
        done(error, body);
        return;
      }
      _wholeReaders.push_back(std::move(done));
    }

    void readChunk(Promise<std::optional<ArrayBuffer>> promise, std::shared_ptr<void> keepAlive) {
      std::unique_lock lock(_mutex);
      if (_mode == Mode::Bulk) {
        lock.unlock();
        promise.reject(failure("The response body has already been read."));
        return;
      }
      _mode = Mode::Stream;
      if (_chunkReader.has_value()) {
        lock.unlock();
        promise.reject(failure("The response body is already being read."));
        return;
      }
      if (!_bytes.empty() || (_body != nullptr && !_body->empty())) {
        // What arrived since the last read, or the whole body if it finished downloading before the first one.
        auto chunk = !_bytes.empty() ? std::exchange(_bytes, {}) : std::vector<uint8_t>(*_body);
        _body.reset();
        _drained.notify_all();
        lock.unlock();
        promise.resolve(ArrayBuffer::move(std::move(chunk)));
        return;
      }
      if (_finished) {
        const auto error = _error;
        lock.unlock();
        if (error != nullptr) {
          promise.reject(std::exception_ptr(error));
        } else {
          promise.resolve(std::nullopt);
        }
        return;
      }
      _chunkReader = std::move(promise);
      _chunkKeepAlive = std::move(keepAlive);
    }

    bool bodyUsed() {
      std::scoped_lock lock(_mutex);
      return _mode != Mode::None;
    }

  private:
    enum class Mode { None, Bulk, Stream };

    /** Whether the current request opened a connection (noteConnecting). Outlives the request's handle. */
    std::atomic<bool> _connecting = false;
    AbortableHandle _request;
    HINTERNET _connect = nullptr;
    std::atomic<bool> _headSettled{false};
    /**
     Released by whoever settles it (`_headSettled`): the resolved promise holds the Response, which holds this task, so
     keeping the promise here would keep both alive for good.
     */
    std::optional<HeadPromise> _head = HeadPromise::pending();
    std::mutex _mutex;
    std::condition_variable _drained;
    Mode _mode = Mode::None;
    /** What arrived and was not read yet. */
    std::vector<uint8_t> _bytes;
    /** The whole body once finished (unless streaming): it never changes, and readers share it. */
    Body _body;
    bool _finished = false;
    std::exception_ptr _error;
    std::string _cancelMessage;
    std::vector<WholeReader> _wholeReaders;
    std::optional<Promise<std::optional<ArrayBuffer>>> _chunkReader;
    std::shared_ptr<void> _chunkKeepAlive;

    void closeConnect() {
      if (_connect != nullptr) {
        WinHttpCloseHandle(_connect);
        _connect = nullptr;
      }
    }

    std::exception_ptr errorFor(const Failure& failed) {
      if (_request.aborted()) {
        std::scoped_lock lock(_mutex);
        return failure(_cancelMessage.empty() ? std::string(kCancelledMessage) : _cancelMessage);
      }
      return failed.message.empty() ? networkError(failed.code) : failure(failed.message);
    }

    /** The finished body for a whole read; never null. Under `_mutex`. */
    Body wholeBody() const {
      static const Body empty = std::make_shared<const std::vector<uint8_t>>();
      return _body != nullptr ? _body : empty;
    }

    /** The head's promise for whoever settles it first; nullopt for everyone after. */
    std::optional<HeadPromise> takeHead() {
      if (_headSettled.exchange(true)) {
        return std::nullopt;
      }
      auto head = std::move(_head);
      _head.reset();
      return head;
    }

    void rejectHead(const std::exception_ptr& error) {
      if (auto head = takeHead()) {
        head->reject(std::exception_ptr(error));
      }
    }

    void exchangeAndRead() {
      std::optional<Failure> failed;
      if (parts.has_value()) {
        failed = encodeMultipart();
      }
      if (!failed.has_value()) {
        failed = exchange(url, data, response);
      }
      if (failed.has_value()) {
        const auto error = errorFor(*failed);
        rejectHead(error);
        finish(error);
        return;
      }
      if (auto head = takeHead()) {
        head->resolve(std::make_shared<HybridResponse>(shared_from_this()));
      }
      readBody();
    }

    /** Sends `request` to `target`, following redirects, until a final response head; the body is then ready to read. */
    std::optional<Failure> exchange(std::string target, RequestData request, Head& into) {
      int redirects = 0;
      int resends = 0;
      bool crossedOrigin = false;
      for (;;) {
        const std::wstring wideUrl = widen(target);
        const auto parsed = parseUrl(wideUrl);
        if (!parsed.has_value()) {
          return Failure{0, "unsupported URL"};
        }
        _request.close();
        closeConnect();
        _connect = WinHttpConnect(session(), parsed->origin.host.c_str(), parsed->origin.port, 0);
        if (_connect == nullptr) {
          return Failure{GetLastError(), {}};
        }
        HINTERNET opened = openRequest(_connect, methodName(request.method), parsed->pathAndQuery.c_str(), parsed->secure ? WINHTTP_FLAG_SECURE : 0);
        if (opened == nullptr) {
          return Failure{GetLastError(), {}};
        }
        _request.reset(opened);
        if (auto failed = prepare(request)) {
          return failed;
        }
        const auto* body = request.body.has_value() && !request.body->empty() ? request.body->data() : nullptr;
        const auto size = request.body.has_value() ? static_cast<DWORD>(request.body->size()) : 0;
        const bool sent = _request.run([&](HINTERNET handle) {
          return WinHttpSendRequest(handle, WINHTTP_NO_ADDITIONAL_HEADERS, 0, const_cast<uint8_t*>(body), size, size, 0);
        });
        if (!sent || !_request.run([](HINTERNET handle) { return WinHttpReceiveResponse(handle, nullptr); })) {
          const DWORD error = GetLastError();
          // The server can close an open connection just as a request is sent on it, which says nothing about the server:
          // browsers and URLSession send it again. WinHTTP reports a reset as a connection error, and an orderly close
          // with no answer as an invalid response.
          const bool closed = !_connecting && (error == ERROR_WINHTTP_CONNECTION_ERROR || error == ERROR_WINHTTP_INVALID_SERVER_RESPONSE);
          if (closed && resends < kMaxResends && isSafe(request.method)) {
            ++resends;
            continue;
          }
          return Failure{closed ? ERROR_WINHTTP_CONNECTION_ERROR : error, {}};
        }
        HINTERNET handle = _request.get();
        if (handle == nullptr) {
          return Failure{ERROR_WINHTTP_OPERATION_CANCELLED, {}};
        }
        DWORD status = 0;
        DWORD statusSize = sizeof(status);
        WinHttpQueryHeaders(handle, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_HEADER_NAME_BY_INDEX, &status, &statusSize,
                            WINHTTP_NO_HEADER_INDEX);
        const bool redirect = status == 301 || status == 302 || status == 303 || status == 307 || status == 308;
        const auto location = redirect ? queryString(handle, WINHTTP_QUERY_LOCATION) : std::nullopt;
        if (location.has_value() && !location->empty()) {
          if (++redirects > kMaxRedirects) {
            return Failure{0, "Too many redirects."};
          }
          const std::wstring next = resolveUrl(wideUrl, *location);
          const auto nextParsed = next.empty() ? std::nullopt : parseUrl(next);
          if (!nextParsed.has_value()) {
            return Failure{0, "unsupported URL"};
          }
          if (parsed->secure && !nextParsed->secure) {
            // Nothing sent over TLS is resent in the clear, and the response would not be the one asked for.
            return Failure{0, "Refused a redirect from https to http: " + narrow(next)};
          }
          request = request.redirected(static_cast<int>(status));
          crossedOrigin = crossedOrigin || !(nextParsed->origin == parsed->origin);
          if (crossedOrigin) {
            // Credentials never follow a redirect to another origin.
            std::erase_if(request.headers, [](const Header& header) {
              const auto name = lowercase(header.first);
              return name == "authorization" || name == "proxy-authorization" || name == "cookie";
            });
          }
          into.redirected = true;
          target = narrow(next);
          // A Location without a fragment keeps the one the request had, as fetch and Cronet do.
          if (const auto hash = wideUrl.find(L'#'); hash != std::wstring::npos && next.find(L'#') == std::wstring::npos) {
            target += narrow(wideUrl.substr(hash));
          }
          continue;
        }
        into.status = status;
        into.url = target;
        into.entries = headerEntries(handle);
        return std::nullopt;
      }
    }

    /** Sets up the request handle just opened: no automatic authentication or redirects, the cookie policy, timeouts, headers. */
    std::optional<Failure> prepare(const RequestData& request) {
      HINTERNET handle = _request.get();
      if (handle == nullptr) {
        return Failure{ERROR_WINHTTP_OPERATION_CANCELLED, {}};
      }
      if (const DWORD error = restrictRequest(handle, cookies ? 0 : WINHTTP_DISABLE_COOKIES); error != ERROR_SUCCESS) {
        return Failure{error, {}};
      }
      DWORD never = WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
      if (!WinHttpSetOption(handle, WINHTTP_OPTION_REDIRECT_POLICY, &never, sizeof(never))) {
        return Failure{GetLastError(), {}};
      }
      _connecting = false;
      auto connecting = reinterpret_cast<DWORD_PTR>(&_connecting);
      if (!WinHttpSetOption(handle, WINHTTP_OPTION_CONTEXT_VALUE, &connecting, sizeof(connecting)) ||
          WinHttpSetStatusCallback(handle, noteConnecting, WINHTTP_CALLBACK_FLAG_CONNECT_TO_SERVER, 0) == WINHTTP_INVALID_STATUS_CALLBACK) {
        return Failure{GetLastError(), {}};
      }
      if (!WinHttpSetTimeouts(handle, 0, kTimeoutMilliseconds, kTimeoutMilliseconds, kTimeoutMilliseconds)) {
        return Failure{GetLastError(), {}};
      }
      for (const auto& [name, value] : request.headers) {
        const std::wstring line = widen(name) + L": " + widen(value);
        if (!WinHttpAddRequestHeaders(handle, line.c_str(), static_cast<DWORD>(line.size()), WINHTTP_ADDREQ_FLAG_ADD | WINHTTP_ADDREQ_FLAG_REPLACE)) {
          return Failure{0, "Could not send the HTTP header \"" + name + "\" (WinHTTP error " + std::to_string(GetLastError()) + ")."};
        }
      }
      return std::nullopt;
    }

    /** Reads the response body of the current request until it ends, fails or is cancelled. */
    void readBody() {
      std::vector<uint8_t> buffer(kReadSize);
      for (;;) {
        DWORD available = 0;
        if (!_request.run([&](HINTERNET handle) { return WinHttpQueryDataAvailable(handle, &available); })) {
          finish(errorFor({GetLastError(), {}}));
          return;
        }
        if (available == 0) {
          finish(nullptr);
          return;
        }
        DWORD read = 0;
        const DWORD wanted = std::min<DWORD>(available, static_cast<DWORD>(buffer.size()));
        if (!_request.run([&](HINTERNET handle) { return WinHttpReadData(handle, buffer.data(), wanted, &read); })) {
          finish(errorFor({GetLastError(), {}}));
          return;
        }
        if (read == 0) {
          finish(nullptr);
          return;
        }
        if (!received(buffer.data(), read)) {
          _request.abort();
          finish(failure(kBodyTooLarge));
          return;
        }
      }
    }

    /** Hands `data` to a waiting reader or keeps it. False if the body kept whole would grow past `kMaxBodySize`. */
    bool received(const uint8_t* data, size_t size) {
      std::optional<Promise<std::optional<ArrayBuffer>>> reader;
      std::shared_ptr<void> keepAlive;
      std::vector<uint8_t> chunk;
      {
        std::unique_lock lock(_mutex);
        if (_chunkReader.has_value()) {
          // A waiting reader means everything received before was handed out.
          reader = std::exchange(_chunkReader, std::nullopt);
          keepAlive = std::exchange(_chunkKeepAlive, nullptr);
          chunk.assign(data, data + size);
        } else {
          if (_mode != Mode::Stream && _bytes.size() + size > kMaxBodySize) {
            return false;
          }
          _bytes.insert(_bytes.end(), data, data + size);
          if (_mode == Mode::Stream) {
            // Stops reading while JS falls behind; readChunk takes the bytes and wakes this up.
            _drained.wait(lock, [&] { return _bytes.size() < kStreamBufferLimit || !_cancelMessage.empty(); });
          }
        }
      }
      if (reader.has_value()) {
        reader->resolve(ArrayBuffer::move(std::move(chunk)));
      }
      return true;
    }

    void finish(const std::exception_ptr& error) {
      std::vector<WholeReader> readers;
      std::optional<Promise<std::optional<ArrayBuffer>>> reader;
      std::shared_ptr<void> keepAlive;
      Body body;
      std::exception_ptr settled;
      {
        std::scoped_lock lock(_mutex);
        if (_finished) {
          return;
        }
        _finished = true;
        // A cancel that came first wins over a body that finished downloading as it happened.
        _error = error == nullptr && !_cancelMessage.empty() ? failure(_cancelMessage) : error;
        if (_error != nullptr) {
          _bytes.clear();
        } else if (_mode != Mode::Stream) {
          // Frozen: whole reads share it, outside the lock, while a cancel only drops this reference.
          _body = std::make_shared<const std::vector<uint8_t>>(std::exchange(_bytes, {}));
        }
        body = wholeBody();
        settled = _error;
        readers = std::move(_wholeReaders);
        _wholeReaders.clear();
        reader = std::exchange(_chunkReader, std::nullopt);
        keepAlive = std::exchange(_chunkKeepAlive, nullptr);
      }
      for (const auto& done : readers) {
        done(settled, body);
      }
      if (reader.has_value()) {
        if (settled != nullptr) {
          reader->reject(std::exception_ptr(settled));
        } else {
          reader->resolve(std::nullopt);
        }
      }
    }

    /**
     Reads a FormData file: an http(s) URL, or a full path or file: URL on a local drive. Upstream reads any absolute path
     or file: URL (and content: URIs on Android); Windows also refuses UNC and device paths (`localDrivePath`).
     */
    std::optional<Failure> readPartFile(const std::string& uri, std::vector<uint8_t>& into, size_t limit) {
      std::filesystem::path path;
      if (uri.rfind("http://", 0) == 0 || uri.rfind("https://", 0) == 0) {
        Head fileHead;
        if (auto failed = exchange(uri, RequestData{}, fileHead)) {
          return failed;
        }
        if (fileHead.status < 200 || fileHead.status >= 300) {
          return Failure{0, "Could not read FormData file (HTTP " + std::to_string(static_cast<int>(fileHead.status)) + "): " + uri};
        }
        std::vector<uint8_t> buffer(kReadSize);
        for (;;) {
          DWORD read = 0;
          if (!_request.run([&](HINTERNET handle) { return WinHttpReadData(handle, buffer.data(), static_cast<DWORD>(buffer.size()), &read); })) {
            return Failure{GetLastError(), {}};
          }
          if (read == 0) {
            return std::nullopt;
          }
          if (into.size() + read > limit) {
            return Failure{0, "FormData file too large: " + uri};
          }
          into.insert(into.end(), buffer.data(), buffer.data() + read);
        }
      }
      if (uri.rfind("file:", 0) == 0) {
        wchar_t local[MAX_PATH * 4];
        DWORD length = static_cast<DWORD>(std::size(local));
        const std::wstring wide = widen(uri);
        if (FAILED(PathCreateFromUrlW(wide.c_str(), local, &length, 0))) {
          return Failure{0, "Invalid FormData file URI: " + uri};
        }
        path = local;
      } else {
        path = std::filesystem::path(widen(uri));
        if (!path.is_absolute()) {
          return Failure{0, "Unsupported FormData file URI: " + uri};
        }
      }
      if (!localDrivePath(path)) {
        return Failure{0, "FormData files must be on a local drive (UNC and device paths are refused): " + uri};
      }
      HANDLE file = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, FILE_FLAG_SEQUENTIAL_SCAN, nullptr);
      if (file == INVALID_HANDLE_VALUE) {
        return Failure{0, "Could not read FormData file: " + uri};
      }
      const std::unique_ptr<void, decltype(&CloseHandle)> closer(file, &CloseHandle);
      // A drive path can still name a device (`C:\COM1`, `C:\CON`), whose read can block forever: files only.
      if (GetFileType(file) != FILE_TYPE_DISK) {
        return Failure{0, "FormData files must be files on a local drive (devices are refused): " + uri};
      }
      std::vector<uint8_t> buffer(kReadSize);
      for (;;) {
        DWORD read = 0;
        if (!ReadFile(file, buffer.data(), static_cast<DWORD>(buffer.size()), &read, nullptr)) {
          return Failure{0, "Could not read FormData file: " + uri};
        }
        if (read == 0) {
          return std::nullopt;
        }
        if (into.size() + read > limit) {
          return Failure{0, "FormData file too large: " + uri};
        }
        into.insert(into.end(), buffer.data(), buffer.data() + read);
      }
    }

    /** Builds the multipart body (files read here, on the worker) and its Content-Type, as upstream does. */
    std::optional<Failure> encodeMultipart() {
      GUID guid{};
      CoCreateGuid(&guid);
      wchar_t text[64];
      StringFromGUID2(guid, text, 64);
      std::string id = narrow(text);
      std::erase_if(id, [](char c) { return c == '{' || c == '}'; });
      const std::string boundary = "NitroFetch-" + id;
      std::vector<uint8_t> body;
      const auto append = [&](const std::string& value) { body.insert(body.end(), value.begin(), value.end()); };
      for (const auto& part : *parts) {
        append("--" + boundary + "\r\n");
        if (part.value.has_value()) {
          append("Content-Disposition: form-data; name=\"" + part.name + "\"\r\n\r\n");
          append(*part.value);
        } else {
          append("Content-Disposition: form-data; name=\"" + part.name + "\"; filename=\"" + part.fileName + "\"\r\n");
          append("Content-Type: " + part.mimeType + "\r\n\r\n");
          if (part.bytes.has_value()) {
            body.insert(body.end(), part.bytes->begin(), part.bytes->end());
          } else {
            std::vector<uint8_t> file;
            // What is left of the body's limit: several files together must stay under it too.
            if (auto failed = readPartFile(*part.fileUri, file, body.size() < kMaxBodySize ? kMaxBodySize - body.size() : 0)) {
              return failed;
            }
            body.insert(body.end(), file.begin(), file.end());
          }
        }
        append("\r\n");
        if (body.size() > kMaxBodySize) {
          return Failure{0, "FormData body too large."};
        }
      }
      append("--" + boundary + "--\r\n");
      if (body.size() > kMaxBodySize) {
        return Failure{0, "FormData body too large."};
      }
      std::erase_if(data.headers, [](const Header& header) { return lowercase(header.first) == "content-type"; });
      data.headers.emplace_back("Content-Type", "multipart/form-data; boundary=" + boundary);
      data.body = std::move(body);
      return std::nullopt;
    }
  };

  /** The Windows code page of an IANA charset name, or 0 if unknown. UTF-8 is handled by the caller. */
  UINT codePage(const std::string& charset) {
    static const std::pair<const char*, UINT> known[] = {
        {"iso-8859-1", 28591}, {"latin1", 28591},      {"us-ascii", 20127},    {"windows-1250", 1250}, {"windows-1251", 1251},
        {"windows-1252", 1252}, {"windows-1253", 1253}, {"windows-1254", 1254}, {"windows-1255", 1255}, {"windows-1256", 1256},
        {"windows-1257", 1257}, {"windows-1258", 1258}, {"iso-8859-2", 28592},  {"iso-8859-5", 28595},  {"iso-8859-7", 28597},
        {"iso-8859-9", 28599},  {"iso-8859-15", 28605}, {"koi8-r", 20866},      {"koi8-u", 21866},      {"shift_jis", 932},
        {"euc-jp", 20932},      {"iso-2022-jp", 50220}, {"gb2312", 936},        {"gbk", 936},           {"gb18030", 54936},
        {"big5", 950},          {"euc-kr", 51949},      {"utf-16le", 1200},     {"utf-16be", 1201},     {"utf-16", 1200},
    };
    for (const auto& [name, page] : known) {
      if (charset == name) {
        return page;
      }
    }
    return 0;
  }

  /**
   The body as text: in the charset the Content-Type declares if Windows knows it, else UTF-8 without a leading BOM.
   Bodies kept whole are at most `kMaxBodySize`, so their sizes fit the `int` lengths of the conversion functions.
   */
  std::string decodeText(const std::vector<uint8_t>& body, const std::string& contentType) {
    std::string charset;
    const auto lower = lowercase(contentType);
    for (size_t at = lower.find("charset="); at != std::string::npos; at = lower.find("charset=", at + 1)) {
      charset = lower.substr(at + 8);
    }
    charset = charset.substr(0, charset.find(';'));
    std::erase_if(charset, [](char c) { return c == '"' || c == ' ' || c == '\t'; });
    const UINT page = charset.empty() || charset == "utf-8" || charset == "utf8" ? 0 : codePage(charset);
    if (page == 1200 || page == 1201) {
      std::wstring wide(body.size() / 2, L'\0');
      for (size_t index = 0; index < wide.size(); ++index) {
        const uint8_t a = body[index * 2];
        const uint8_t b = body[index * 2 + 1];
        wide[index] = static_cast<wchar_t>(page == 1200 ? (a | (b << 8)) : ((a << 8) | b));
      }
      if (!wide.empty() && wide[0] == 0xFEFF) {
        wide.erase(0, 1);
      }
      return narrow(wide);
    }
    if (page != 0 && !body.empty()) {
      const auto* bytes = reinterpret_cast<const char*>(body.data());
      const int length = MultiByteToWideChar(page, 0, bytes, static_cast<int>(body.size()), nullptr, 0);
      if (length > 0) {
        std::wstring wide(static_cast<size_t>(length), L'\0');
        MultiByteToWideChar(page, 0, bytes, static_cast<int>(body.size()), wide.data(), length);
        return narrow(wide);
      }
    }
    size_t start = body.size() >= 3 && body[0] == 0xEF && body[1] == 0xBB && body[2] == 0xBF ? 3 : 0;
    // Invalid UTF-8 becomes U+FFFD, as TextDecoder does.
    const auto* bytes = reinterpret_cast<const char*>(body.data()) + start;
    const int count = static_cast<int>(body.size() - start);
    if (count == 0) {
      return {};
    }
    const int length = MultiByteToWideChar(CP_UTF8, 0, bytes, count, nullptr, 0);
    std::wstring wide(static_cast<size_t>(length), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, bytes, count, wide.data(), length);
    return narrow(wide);
  }

} // namespace detail

using detail::FetchTask;

// ------------------------------------------------------------------------------------------- Networking
Promise<std::shared_ptr<HybridResponseSpec>> HybridNetworking::fetch(const std::string& url, const std::optional<RequestOptions>& options,
                                                                     const std::optional<std::shared_ptr<HybridFetchCancellationSpec>>& cancellation) {
  using Result = Promise<std::shared_ptr<HybridResponseSpec>>;
  const auto normalized = detail::normalizeUrl(url);
  const std::wstring wideUrl = detail::widen(normalized.value_or(std::string()));
  URL_COMPONENTS components{};
  components.dwStructSize = sizeof(components);
  components.dwSchemeLength = static_cast<DWORD>(-1);
  components.dwHostNameLength = static_cast<DWORD>(-1);
  components.dwUserNameLength = static_cast<DWORD>(-1);
  components.dwPasswordLength = static_cast<DWORD>(-1);
  if (!normalized.has_value() || !WinHttpCrackUrl(wideUrl.c_str(), static_cast<DWORD>(wideUrl.size()), 0, &components)) {
    return Result::rejected(detail::failure("Invalid URL: \"" + url + "\""));
  }
  if (components.dwUserNameLength > 0 || components.dwPasswordLength > 0) {
    // As the fetch standard does: credentials go in an Authorization header, never in a URL (or Response.url).
    return Result::rejected(detail::failure("Invalid URL: URLs with credentials are not supported."));
  }
  auto task = std::make_shared<FetchTask>();
  task->url = *normalized;
  const RequestMethod method = options.has_value() && options->method.has_value() ? *options->method : RequestMethod::GET;
  task->data.method = method;
  const bool hasBody = options.has_value() && (options->body.has_value() || options->bodyFormData.has_value());
  if (hasBody && (method == RequestMethod::GET || method == RequestMethod::HEAD)) {
    return Result::rejected(detail::failure("GET and HEAD requests cannot have a body."));
  }
  if (options.has_value() && options->headers.has_value()) {
    for (const auto& [name, value] : *options->headers) {
      if (auto problem = detail::invalidHeader(name, value); !problem.empty()) {
        return Result::rejected(detail::failure(problem));
      }
      if (detail::platformHeader(name)) {
        // WinHTTP writes Host from the URL and frames the body itself, as URLSession and Cronet do.
        continue;
      }
      task->data.headers.emplace_back(name, value);
    }
  }
  task->cookies = !options.has_value() || options->handleCookies.value_or(true);
  // A JS ArrayBuffer is only valid during this call: copy it now.
  if (options.has_value() && options->body.has_value()) {
    std::string contentType;
    if (const auto* buffer = std::get_if<ArrayBuffer>(&*options->body)) {
      const auto* data = buffer->data();
      task->data.body = data == nullptr ? std::vector<uint8_t>() : std::vector<uint8_t>(data, data + buffer->size());
      contentType = "application/octet-stream";
    } else {
      const auto& text = std::get<std::string>(*options->body);
      task->data.body = std::vector<uint8_t>(text.begin(), text.end());
      contentType = "text/plain;charset=UTF-8";
    }
    const bool hasContentType = std::any_of(task->data.headers.begin(), task->data.headers.end(),
                                            [](const detail::Header& header) { return detail::lowercase(header.first) == "content-type"; });
    if (!hasContentType) {
      task->data.headers.emplace_back("Content-Type", contentType);
    }
  }
  if (options.has_value() && options->bodyFormData.has_value()) {
    std::vector<detail::Part> parts;
    for (const auto& part : *options->bodyFormData) {
      detail::Part copy{part.name, part.value, std::nullopt, std::nullopt, part.fileName.value_or("file"), part.mimeType.value_or("application/octet-stream")};
      if (!part.value.has_value()) {
        if (part.fileUri.has_value()) {
          copy.fileUri = part.fileUri;
        } else if (part.bytes.has_value()) {
          const auto* data = part.bytes->data();
          copy.bytes = data == nullptr ? std::vector<uint8_t>() : std::vector<uint8_t>(data, data + part.bytes->size());
        } else {
          return Result::rejected(detail::failure("Missing FormData file URI or bytes."));
        }
      }
      parts.push_back(std::move(copy));
    }
    task->parts = std::move(parts);
  }
  auto promise = task->headPromise();
  if (cancellation.has_value() && *cancellation != nullptr) {
    auto group = std::dynamic_pointer_cast<HybridFetchCancellation>(*cancellation);
    if (group == nullptr) {
      throw std::invalid_argument("Invalid fetch cancellation object.");
    }
    if (!group->attach(task)) {
      task->cancel(detail::kCancelledMessage);
      return promise;
    }
  }
  if (!detail::track(task)) {
    task->cancel(detail::kTeardownMessage);
    return promise;
  }
  detail::startWorker([task] { task->run(); });
  return promise;
}

// ------------------------------------------------------------------------------------------- diagnostics
size_t diagnostics::liveFetchTasks() {
  return detail::liveFetchTasks.load();
}

// ------------------------------------------------------------------------------------------- FetchCancellation
bool HybridFetchCancellation::getCancelled() {
  std::scoped_lock lock(_mutex);
  return _cancelled;
}

void HybridFetchCancellation::cancel() {
  std::vector<std::weak_ptr<FetchTask>> tasks;
  {
    std::scoped_lock lock(_mutex);
    _cancelled = true;
    tasks = std::move(_tasks);
    _tasks.clear();
  }
  for (const auto& weak : tasks) {
    if (auto task = weak.lock()) {
      task->cancel(detail::kCancelledMessage);
    }
  }
}

bool HybridFetchCancellation::attach(const std::shared_ptr<FetchTask>& task) {
  std::scoped_lock lock(_mutex);
  if (_cancelled) {
    return false;
  }
  std::erase_if(_tasks, [](const std::weak_ptr<FetchTask>& weak) { return weak.expired(); });
  _tasks.push_back(task);
  return true;
}

// ------------------------------------------------------------------------------------------- Response
HybridResponse::HybridResponse(std::shared_ptr<FetchTask> task) : _task(std::move(task)) {}

HybridResponse::~HybridResponse() {
  // Only a finished download is left alone: cancel() drops what is unread either way.
  _task->cancel(detail::kCancelledMessage);
}

std::unordered_map<std::string, std::string> HybridResponse::getHeaders() {
  std::unordered_map<std::string, std::string> fields;
  for (const auto& entry : _task->response.entries) {
    auto [position, inserted] = fields.emplace(entry.name, entry.value);
    if (!inserted) {
      position->second += ", " + entry.value;
    }
  }
  return fields;
}

std::vector<ResponseHeader> HybridResponse::getHeaderEntries() {
  return _task->response.entries;
}

double HybridResponse::getStatus() {
  return _task->response.status;
}

bool HybridResponse::getOk() {
  return _task->response.status >= 200 && _task->response.status < 300;
}

std::string HybridResponse::getStatusText() {
  return {};
}

std::string HybridResponse::getUrl() {
  return _task->response.url;
}

bool HybridResponse::getRedirected() {
  return _task->response.redirected;
}

ResponseType HybridResponse::getType() {
  return ResponseType::BASIC;
}

bool HybridResponse::getBodyUsed() {
  return _task->bodyUsed();
}

Promise<ArrayBuffer> HybridResponse::arrayBuffer() {
  auto promise = Promise<ArrayBuffer>::pending();
  // The reader keeps this response alive: dropping it while a read is pending must not cancel the download.
  auto self = std::dynamic_pointer_cast<HybridResponse>(shared_from_this());
  _task->readWhole([promise, self](const std::exception_ptr& error, const FetchTask::Body& body) {
    if (error != nullptr) {
      promise.reject(std::exception_ptr(error));
      return;
    }
    // The copy can fail (out of memory): the read rejects instead of staying pending, as `finish()` already handed it off.
    std::optional<ArrayBuffer> buffer;
    try {
      buffer = ArrayBuffer::copy(*body);
    } catch (...) {
      promise.reject(std::current_exception());
      return;
    }
    promise.resolve(std::move(*buffer));
  });
  return promise;
}

Promise<std::string> HybridResponse::text() {
  auto promise = Promise<std::string>::pending();
  auto self = std::dynamic_pointer_cast<HybridResponse>(shared_from_this());
  std::string contentType;
  for (const auto& entry : _task->response.entries) {
    if (entry.name == "content-type") {
      contentType = entry.value;
    }
  }
  _task->readWhole([promise, self, contentType](const std::exception_ptr& error, const FetchTask::Body& body) {
    if (error != nullptr) {
      promise.reject(std::exception_ptr(error));
      return;
    }
    std::string text;
    try {
      text = detail::decodeText(*body, contentType);
    } catch (...) {
      promise.reject(std::current_exception());
      return;
    }
    promise.resolve(std::move(text));
  });
  return promise;
}

Promise<AnyJSON> HybridResponse::json() {
  auto promise = Promise<AnyJSON>::pending();
  auto self = std::dynamic_pointer_cast<HybridResponse>(shared_from_this());
  _task->readWhole([promise, self](const std::exception_ptr& error, const FetchTask::Body& body) {
    if (error != nullptr) {
      promise.reject(std::exception_ptr(error));
      return;
    }
    // UTF-8, skipping a leading BOM; JSON.parse runs when the value reaches JS, and its error rejects there.
    const auto& bytes = *body;
    const size_t start = bytes.size() >= 3 && bytes[0] == 0xEF && bytes[1] == 0xBB && bytes[2] == 0xBF ? 3 : 0;
    std::optional<AnyJSON> json;
    try {
      json = AnyJSON{std::string(bytes.begin() + static_cast<std::ptrdiff_t>(start), bytes.end())};
    } catch (...) {
      promise.reject(std::current_exception());
      return;
    }
    promise.resolve(std::move(*json));
  });
  return promise;
}

Promise<std::optional<ArrayBuffer>> HybridResponse::readBodyChunk() {
  auto promise = Promise<std::optional<ArrayBuffer>>::pending();
  _task->readChunk(promise, std::dynamic_pointer_cast<HybridResponse>(shared_from_this()));
  return promise;
}

void HybridResponse::cancelBody() {
  _task->cancel(detail::kCancelledMessage);
}

} // namespace margelo::nitro::networking
