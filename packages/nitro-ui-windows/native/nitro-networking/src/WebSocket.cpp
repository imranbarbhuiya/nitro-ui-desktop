#include "WinHttp.hpp"
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUINetworking/HybridWebSocket.hpp>
#include <chrono>
#include <condition_variable>
#include <deque>
#include <map>
#include <optional>
#include <stdexcept>
#include <utility>
#include <vector>

// The WebSocket's state follows nitro-networking's Android implementation (WebSocketState): listeners and buffered
// messages belong to the JS thread, late listeners hear about an open, closed or failed socket, messages that arrive
// before the first message listener are kept (up to 64 or 1 MiB), and sends made while connecting wait for the open.
// The connection is WinHTTP's: one worker connects and receives, a second sends, so a slow send never blocks the JS
// thread and the two directions do not wait for each other.

namespace margelo::nitro::networking {

namespace detail {

  using Message = std::variant<ArrayBuffer, std::string>;
  template <typename Signature>
  using Listeners = std::map<size_t, Callback<Signature>>;

  constexpr const char* kClosedMessage = "The WebSocket is closed.";
  constexpr size_t kBufferedMessages = 64;
  constexpr size_t kBufferedBytes = 1024 * 1024;
  constexpr DWORD kReceiveSize = 64 * 1024;
  /** The largest message received: a bigger one closes the socket with 1009 (message too big) and an error. */
  constexpr size_t kMaxMessageSize = 16 * 1024 * 1024;
  constexpr const char* kMessageTooBig = "The WebSocket received a message larger than 16 MiB.";
  /** Connecting and the handshake, like `fetch`'s request timeout. */
  constexpr int kHandshakeTimeoutMilliseconds = 60'000;
  /** How long a local close waits for the server's close frame before dropping the connection. */
  constexpr auto kCloseHandshakeWait = std::chrono::seconds(2);

  bool onUIThread() {
    return GetCurrentThreadId() == nitro::windows::uiThreadId();
  }

  /** A message on its way to the server, copied off the JS heap. */
  struct Outgoing {
    std::vector<uint8_t> bytes;
    bool binary = false;
  };

  Outgoing outgoing(const Message& message) {
    if (const auto* text = std::get_if<std::string>(&message)) {
      return Outgoing{std::vector<uint8_t>(text->begin(), text->end()), false};
    }
    const auto& buffer = std::get<ArrayBuffer>(message);
    const uint8_t* data = buffer.data();
    return Outgoing{data == nullptr ? std::vector<uint8_t>() : std::vector<uint8_t>(data, data + buffer.size()), true};
  }

  class SocketState;

  /** The WinHTTP side of a socket: its handles and worker threads. Methods are safe on any thread. */
  class Transport final : public Abortable, public std::enable_shared_from_this<Transport> {
  public:
    Transport(std::wstring host, INTERNET_PORT port, bool secure, std::wstring path)
        : _host(std::move(host)), _port(port), _secure(secure), _path(std::move(path)) {}

    std::weak_ptr<SocketState> state;

    /** Starts connecting. False, starting nothing, while a runtime is being torn down. */
    bool start() {
      if (!track(shared_from_this())) {
        return false;
      }
      startWorker([self = shared_from_this()] { self->run(); });
      return true;
    }

    /** Queues a message once open. Rejects at once if the socket is closing or closed. */
    void enqueue(Outgoing message, const Promise<void>& promise) {
      {
        std::scoped_lock lock(_mutex);
        if (!_aborted && !_closing && !_ended) {
          _outbox.emplace_back(std::move(message), promise);
          _changed.notify_all();
          return;
        }
      }
      promise.reject(failure(kClosedMessage));
    }

    /** Sends a close frame with `status` once open, waits briefly for the server's, then drops the connection. */
    void close(USHORT status = WINHTTP_WEB_SOCKET_SUCCESS_CLOSE_STATUS) {
      {
        std::unique_lock lock(_mutex);
        if (_closing || _aborted) {
          return;
        }
        _closing = true;
        _closeStatus = status;
        if (!_senderRunning) {
          // Still connecting (or already ended): nothing to say goodbye on.
          abortLocked(kClosedMessage);
          return;
        }
        _changed.notify_all();
        if (!_sending) {
          return;
        }
      }
      // A send is under way: to a peer that stopped reading it blocks until the send timeout, and the sender says goodbye
      // only after it. The close is bounded from here instead: the connection drops if it has not ended in time, which
      // fails that send, and the sender rejects the queued ones.
      startWorker([self = shared_from_this()] {
        std::unique_lock lock(self->_mutex);
        if (!self->_changed.wait_for(lock, kCloseHandshakeWait, [&] { return self->_ended || self->_aborted; })) {
          self->abortLocked(kClosedMessage);
        }
      });
    }

    /** Drops the connection at once. */
    void abort(const char* message = kClosedMessage) {
      std::scoped_lock lock(_mutex);
      abortLocked(message);
    }

    void abortForTeardown() override;

  private:
    // ------------------------------------------------------------------------------------- worker side
    void run();
    void connectAndReceive();
    void receiveLoop();
    void sendLoop();
    void sendUntilClosed();
    /** An unexpected exception on a worker: JS hears about it (unless closed locally) and the connection drops. */
    void failUnexpectedly(const std::exception_ptr& error);
    void endConnection();
    void post(std::function<void(SocketState&)> task);

    /** Runs a call on the WebSocket handle unless the connection was dropped; returns its error code. */
    template <typename Call>
    DWORD onSocket(Call&& call) {
      HINTERNET handle = nullptr;
      {
        std::scoped_lock lock(_mutex);
        if (_aborted || _socket == nullptr) {
          return ERROR_WINHTTP_OPERATION_CANCELLED;
        }
        handle = _socket;
        ++_calls;
      }
      const DWORD error = call(handle);
      std::scoped_lock lock(_mutex);
      --_calls;
      _changed.notify_all();
      return error;
    }

    void abortLocked(const char* message) {
      if (_aborted) {
        return;
      }
      _aborted = true;
      _abortMessage = message;
      _request.abort();
      if (_socket != nullptr && !_socketClosed) {
        // A worker blocked in a call on the handle gets an error back; later calls see `_aborted` first.
        WinHttpCloseHandle(_socket);
        _socketClosed = true;
      }
      _changed.notify_all();
    }

    const std::wstring _host;
    const INTERNET_PORT _port;
    const bool _secure;
    const std::wstring _path;

    AbortableHandle _request;
    std::mutex _mutex;
    std::condition_variable _changed;
    HINTERNET _socket = nullptr;
    bool _socketClosed = false;
    int _calls = 0;
    bool _aborted = false;
    std::string _abortMessage = kClosedMessage;
    bool _closing = false;
    /** The server sent its close frame: the receiver answers it, the sender does not. */
    bool _peerClosed = false;
    USHORT _closeStatus = WINHTTP_WEB_SOCKET_SUCCESS_CLOSE_STATUS;
    bool _ended = false;
    bool _senderRunning = false;
    /** The sender is in `WinHttpWebSocketSend`. */
    bool _sending = false;
    std::deque<std::pair<Outgoing, Promise<void>>> _outbox;
  };

  /** A socket as JS sees it. JS thread only. */
  class SocketState final : public std::enable_shared_from_this<SocketState> {
  public:
    std::shared_ptr<Transport> transport;
    bool opened = false;
    bool closed = false;
    bool observedMessages = false;
    std::exception_ptr terminalError;
    std::deque<Message> buffered;
    size_t bufferedSize = 0;
    Listeners<void()> openedListeners;
    Listeners<void()> closedListeners;
    Listeners<void(const Message&)> messageListeners;
    Listeners<void(const std::exception_ptr&)> errorListeners;

    template <typename Signature, typename... Args>
    static void invoke(const Callback<Signature>& callback, const Args&... args) {
      try {
        callback.callSync(args...);
      } catch (...) {
        nitroui::UncaughtErrorReporter::report(ErrorSource::JSCallback, std::current_exception());
      }
    }

    template <typename Signature, typename... Args>
    void emit(const Listeners<Signature>& listeners, const Args&... args) {
      const auto snapshot = listeners;  // a listener may remove itself or others
      for (const auto& [id, callback] : snapshot) {
        invoke(callback, args...);
      }
    }

    template <typename Signature>
    ListenerSubscription subscribe(Listeners<Signature> SocketState::*member, const Callback<Signature>& listener) {
      const size_t id = _nextListener++;
      if (!closed) {
        (this->*member).emplace(id, listener);
      }
      auto remove = Callback<void()>::make([weak = weak_from_this(), member, id] {
        if (auto self = weak.lock()) {
          (self.get()->*member).erase(id);
        }
      });
      return ListenerSubscription(std::move(remove));
    }

    void didOpen() {
      if (closed) {
        return;
      }
      opened = true;
      emit(openedListeners);
      auto waiting = std::move(_pending);
      _pending.clear();
      for (auto& [message, promise] : waiting) {
        if (closed) {
          promise.reject(failure(kClosedMessage));
        } else {
          transport->enqueue(std::move(message), promise);
        }
      }
    }

    Promise<void> send(const Message& message) {
      if (closed) {
        return Promise<void>::rejected(failure(kClosedMessage));
      }
      auto promise = Promise<void>::pending();
      if (opened) {
        transport->enqueue(outgoing(message), promise);
      } else {
        _pending.emplace_back(outgoing(message), promise);
      }
      return promise;
    }

    void receive(Message message) {
      if (closed) {
        return;
      }
      if (!observedMessages) {
        const size_t size = std::holds_alternative<ArrayBuffer>(message) ? std::get<ArrayBuffer>(message).size()
                                                                         : std::get<std::string>(message).size();
        if (buffered.size() >= kBufferedMessages || bufferedSize + size > kBufferedBytes) {
          transport->close(WINHTTP_WEB_SOCKET_MESSAGE_TOO_BIG_CLOSE_STATUS);
          finish(failure("WebSocket receive buffer exceeded 64 messages or 1 MiB."));
          return;
        }
        buffered.push_back(std::move(message));
        bufferedSize += size;
        return;
      }
      emit(messageListeners, message);
    }

    /** The socket is done: pending sends reject, listeners hear `error` (if any) then closed, and are released. */
    void finish(const std::exception_ptr& error = nullptr, bool notify = true, const char* closedMessage = kClosedMessage) {
      if (closed) {
        return;
      }
      closed = true;
      terminalError = error;
      auto waiting = std::move(_pending);
      _pending.clear();
      buffered.clear();
      bufferedSize = 0;
      const auto rejection = error != nullptr ? error : failure(closedMessage);
      for (const auto& entry : waiting) {
        entry.second.reject(std::exception_ptr(rejection));
      }
      if (notify) {
        if (error != nullptr) {
          emit(errorListeners, error);
        }
        emit(closedListeners);
      }
      openedListeners.clear();
      messageListeners.clear();
      errorListeners.clear();
      closedListeners.clear();
    }

    /** A local close: no error, and the server is told. */
    void shutdown(bool notify) {
      if (closed) {
        return;
      }
      transport->close();
      finish(nullptr, notify);
    }

  private:
    size_t _nextListener = 0;
    std::vector<std::pair<Outgoing, Promise<void>>> _pending;
  };

  // --------------------------------------------------------------------------------------- Transport
  void Transport::abortForTeardown() {
    // The host runs teardown hooks on the JS thread while the runtime still exists: settle the socket there,
    // without calling into a runtime that is going away.
    if (auto socket = state.lock(); socket != nullptr && onUIThread()) {
      socket->finish(nullptr, false, kTeardownMessage);
    }
    abort(kTeardownMessage);
  }

  void Transport::post(std::function<void(SocketState&)> task) {
    nitro::windows::enqueueOnUIThread([weak = state, task = std::move(task)] {
      if (auto socket = weak.lock()) {
        task(*socket);
      }
    });
  }

  void Transport::failUnexpectedly(const std::exception_ptr& error) {
    bool local = false;
    {
      std::scoped_lock lock(_mutex);
      local = _aborted || _closing;
    }
    if (!local) {
      post([error](SocketState& socket) { socket.finish(error); });
    }
    abort(kClosedMessage);
  }

  void Transport::run() {
    try {
      connectAndReceive();
    } catch (...) {
      failUnexpectedly(std::current_exception());
      endConnection();
    }
  }

  void Transport::connectAndReceive() {
    struct ConnectHandle {
      HINTERNET handle = nullptr;
      ~ConnectHandle() {
        if (handle != nullptr) {
          WinHttpCloseHandle(handle);
        }
      }
    } connect;

    const auto fail = [this](const std::exception_ptr& error) {
      {
        std::scoped_lock lock(_mutex);
        if (_aborted || _closing) {
          return;  // closed or torn down locally: the state is settled already
        }
      }
      post([error](SocketState& socket) { socket.finish(error); });
    };

    connect.handle = WinHttpConnect(session(), _host.c_str(), _port, 0);
    if (connect.handle == nullptr) {
      fail(networkError(GetLastError()));
      endConnection();
      return;
    }
    _request.reset(openRequest(connect.handle, L"GET", _path.c_str(), _secure ? WINHTTP_FLAG_SECURE : 0));
    if (_request.get() == nullptr) {
      fail(_request.aborted() ? failure(kClosedMessage) : networkError(GetLastError()));
      endConnection();
      return;
    }
    // As for fetch: no automatic authentication, so no Windows credentials sent on a challenge. Redirects are not
    // followed (WinHTTP would follow them without fetch's rules): a 3xx fails the handshake with its status.
    DWORD never = WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
    DWORD setupError = restrictRequest(_request.get());
    if (setupError == ERROR_SUCCESS &&
        (!WinHttpSetOption(_request.get(), WINHTTP_OPTION_REDIRECT_POLICY, &never, sizeof(never)) ||
         !WinHttpSetOption(_request.get(), WINHTTP_OPTION_UPGRADE_TO_WEB_SOCKET, nullptr, 0) ||
         !WinHttpSetTimeouts(_request.get(), 0, kHandshakeTimeoutMilliseconds, kHandshakeTimeoutMilliseconds, kHandshakeTimeoutMilliseconds))) {
      setupError = GetLastError();
    }
    if (setupError != ERROR_SUCCESS) {
      fail(networkError(setupError));
      _request.close();
      endConnection();
      return;
    }

    const bool sent = _request.run([](HINTERNET request) {
      return WinHttpSendRequest(request, WINHTTP_NO_ADDITIONAL_HEADERS, 0, WINHTTP_NO_REQUEST_DATA, 0, 0, 0);
    });
    const bool answered = sent && _request.run([](HINTERNET request) { return WinHttpReceiveResponse(request, nullptr); });
    if (!answered) {
      fail(networkError(_request.aborted() ? ERROR_WINHTTP_OPERATION_CANCELLED : GetLastError()));
      _request.close();
      endConnection();
      return;
    }
    DWORD status = 0;
    DWORD statusSize = sizeof(status);
    WinHttpQueryHeaders(_request.get(), WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_HEADER_NAME_BY_INDEX, &status,
                        &statusSize, WINHTTP_NO_HEADER_INDEX);
    if (status != HTTP_STATUS_SWITCH_PROTOCOLS) {
      fail(failure("The WebSocket handshake failed: the server answered with HTTP status " + std::to_string(status) + "."));
      _request.close();
      endConnection();
      return;
    }
    // The receive timeout ends here: a socket may stay quiet for as long as both ends want, and the WebSocket handle takes
    // the request's timeouts, so a 60 s receive timeout would drop a socket idle for a minute. The send timeout stays:
    // a send to a peer that stopped reading fails after it instead of blocking the sender for good.
    DWORD unlimited = 0;
    if (!WinHttpSetOption(_request.get(), WINHTTP_OPTION_RECEIVE_TIMEOUT, &unlimited, sizeof(unlimited))) {
      fail(networkError(GetLastError()));
      _request.close();
      endConnection();
      return;
    }
    HINTERNET socket = WinHttpWebSocketCompleteUpgrade(_request.get(), 0);
    const DWORD upgradeError = socket == nullptr ? GetLastError() : ERROR_SUCCESS;
    _request.close();
    if (socket == nullptr) {
      fail(networkError(upgradeError));
      endConnection();
      return;
    }
    {
      std::scoped_lock lock(_mutex);
      if (_aborted || _closing) {
        WinHttpCloseHandle(socket);
        _ended = true;
        return;
      }
      _socket = socket;
      _senderRunning = true;
    }
    startWorker([self = shared_from_this()] { self->sendLoop(); });
    post([](SocketState& socket) { socket.didOpen(); });
    receiveLoop();
    endConnection();
  }

  void Transport::receiveLoop() {
    std::vector<uint8_t> message;
    // After a message over kMaxMessageSize: the rest of it, and anything after, is dropped until the server's close frame.
    bool discarding = false;
    const auto tooBig = [&] {
      message = {};
      if (discarding) {
        return;
      }
      discarding = true;
      bool local = false;
      {
        std::scoped_lock lock(_mutex);
        local = _aborted || _closing;
      }
      if (!local) {
        post([](SocketState& socket) { socket.finish(failure(kMessageTooBig)); });
        close(WINHTTP_WEB_SOCKET_MESSAGE_TOO_BIG_CLOSE_STATUS);
      }
    };
    for (;;) {
      const size_t offset = message.size();
      message.resize(offset + kReceiveSize);
      DWORD read = 0;
      WINHTTP_WEB_SOCKET_BUFFER_TYPE type = WINHTTP_WEB_SOCKET_BINARY_MESSAGE_BUFFER_TYPE;
      const DWORD error = onSocket([&](HINTERNET handle) {
        return WinHttpWebSocketReceive(handle, message.data() + offset, kReceiveSize, &read, &type);
      });
      message.resize(offset + (error == ERROR_SUCCESS ? read : 0));
      if (error == ERROR_SUCCESS && type != WINHTTP_WEB_SOCKET_CLOSE_BUFFER_TYPE && (discarding || message.size() > kMaxMessageSize)) {
        tooBig();
        continue;
      }
      if (error != ERROR_SUCCESS) {
        bool local = false;
        {
          std::scoped_lock lock(_mutex);
          local = _aborted || _closing;
        }
        if (!local) {
          // The connection dropped without a close frame, or a receive failed: a terminal error, then closed.
          post([failed = networkError(error)](SocketState& socket) { socket.finish(failed); });
        }
        return;
      }
      switch (type) {
        case WINHTTP_WEB_SOCKET_BINARY_MESSAGE_BUFFER_TYPE: {
          post([data = std::make_shared<std::vector<uint8_t>>(std::move(message))](SocketState& socket) {
            socket.receive(ArrayBuffer::move(std::move(*data)));
          });
          message = {};
          break;
        }
        case WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE: {
          post([text = std::string(message.begin(), message.end())](SocketState& socket) { socket.receive(text); });
          message.clear();
          break;
        }
        case WINHTTP_WEB_SOCKET_BINARY_FRAGMENT_BUFFER_TYPE:
        case WINHTTP_WEB_SOCKET_UTF8_FRAGMENT_BUFFER_TYPE:
          break;  // more of the same message follows
        case WINHTTP_WEB_SOCKET_CLOSE_BUFFER_TYPE: {
          bool local = false;
          {
            std::scoped_lock lock(_mutex);
            local = _closing;
            _closing = true;  // the sender stops; nothing more goes out
            _peerClosed = true;
            _changed.notify_all();
          }
          if (!local) {
            // The server closed, with any code: closed, without an error (as on Android and iOS). Answer its close frame.
            post([](SocketState& socket) { socket.finish(); });
            onSocket([](HINTERNET handle) { return WinHttpWebSocketShutdown(handle, WINHTTP_WEB_SOCKET_SUCCESS_CLOSE_STATUS, nullptr, 0); });
          }
          return;
        }
      }
    }
  }

  void Transport::sendLoop() {
    try {
      sendUntilClosed();
    } catch (...) {
      failUnexpectedly(std::current_exception());
      std::deque<std::pair<Outgoing, Promise<void>>> rejected;
      {
        std::scoped_lock lock(_mutex);
        rejected = std::move(_outbox);
        _outbox.clear();
      }
      for (const auto& entry : rejected) {
        entry.second.reject(failure(kClosedMessage));
      }
    }
    std::scoped_lock lock(_mutex);
    _senderRunning = false;
    _changed.notify_all();
  }

  void Transport::sendUntilClosed() {
    for (;;) {
      // Empty until a message is taken: a placeholder promise would be destroyed pending, which Nitro logs as dangling.
      std::optional<std::pair<Outgoing, Promise<void>>> item;
      bool sayGoodbye = false;
      {
        std::unique_lock lock(_mutex);
        _changed.wait(lock, [&] { return !_outbox.empty() || _closing || _ended || _aborted; });
        if (_aborted || _ended || _closing) {
          auto rejected = std::move(_outbox);
          _outbox.clear();
          const std::string message = _aborted ? _abortMessage : kClosedMessage;
          sayGoodbye = _closing && !_peerClosed && !_aborted && !_ended;
          lock.unlock();
          for (const auto& entry : rejected) {
            entry.second.reject(failure(message));
          }
          if (!sayGoodbye) {
            break;
          }
        } else {
          item = std::move(_outbox.front());
          _outbox.pop_front();
          _sending = true;
        }
      }
      if (sayGoodbye) {
        USHORT status = WINHTTP_WEB_SOCKET_SUCCESS_CLOSE_STATUS;
        {
          std::scoped_lock lock(_mutex);
          status = _closeStatus;
        }
        onSocket([status](HINTERNET handle) { return WinHttpWebSocketShutdown(handle, status, nullptr, 0); });
        std::unique_lock lock(_mutex);
        if (!_changed.wait_for(lock, kCloseHandshakeWait, [&] { return _ended || _aborted; })) {
          abortLocked(kClosedMessage);
        }
        break;
      }
      auto& [message, promise] = *item;
      const DWORD error = onSocket([&](HINTERNET handle) {
        return WinHttpWebSocketSend(handle,
                                    message.binary ? WINHTTP_WEB_SOCKET_BINARY_MESSAGE_BUFFER_TYPE : WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE,
                                    message.bytes.empty() ? nullptr : message.bytes.data(), static_cast<DWORD>(message.bytes.size()));
      });
      {
        std::scoped_lock lock(_mutex);
        _sending = false;
      }
      if (error == ERROR_SUCCESS) {
        promise.resolve();
      } else {
        std::string closedMessage;
        {
          std::scoped_lock lock(_mutex);
          if (_aborted) {
            closedMessage = _abortMessage;
          } else if (_closing || _ended) {
            closedMessage = kClosedMessage;
          }
        }
        promise.reject(closedMessage.empty() ? networkError(error) : failure(closedMessage));
      }
    }
  }

  void Transport::endConnection() {
    std::unique_lock lock(_mutex);
    _ended = true;
    _changed.notify_all();
    // The sender finishes its current send, or fails it if the connection is gone; bounded in case it does not.
    if (!_changed.wait_for(lock, std::chrono::seconds(5), [&] { return !_senderRunning && _calls == 0; })) {
      abortLocked(kClosedMessage);
      _changed.wait_for(lock, std::chrono::seconds(5), [&] { return !_senderRunning && _calls == 0; });
    }
    if (_socket != nullptr && !_socketClosed) {
      WinHttpCloseHandle(_socket);
      _socketClosed = true;
    }
  }

  /** The parts of a `ws://` or `wss://` URL WinHTTP connects to. Throws for anything else. */
  struct SocketUrl {
    std::wstring host;
    INTERNET_PORT port = 0;
    bool secure = false;
    std::wstring path;
  };

  SocketUrl parseSocketUrl(const std::string& url) {
    const std::string scheme = lowercase(url.substr(0, url.find("://")));
    const auto normalized = normalizeUrl(url);
    if ((scheme != "ws" && scheme != "wss") || !normalized.has_value()) {
      throw std::invalid_argument("Expected an absolute ws:// or wss:// URL.");
    }
    const bool secure = scheme == "wss";
    // WinHTTP cracks http and https: the same URL with that scheme has the same host, port and path.
    const std::wstring httpUrl = widen((secure ? "https" : "http") + normalized->substr(scheme.size()));
    URL_COMPONENTS parts{};
    parts.dwStructSize = sizeof(parts);
    parts.dwHostNameLength = static_cast<DWORD>(-1);
    parts.dwUrlPathLength = static_cast<DWORD>(-1);
    parts.dwExtraInfoLength = static_cast<DWORD>(-1);
    parts.dwUserNameLength = static_cast<DWORD>(-1);
    parts.dwPasswordLength = static_cast<DWORD>(-1);
    if (!WinHttpCrackUrl(httpUrl.c_str(), static_cast<DWORD>(httpUrl.size()), 0, &parts) || parts.dwHostNameLength == 0) {
      throw std::invalid_argument("Expected an absolute ws:// or wss:// URL.");
    }
    if (parts.dwUserNameLength > 0 || parts.dwPasswordLength > 0) {
      throw std::invalid_argument("WebSocket URLs with credentials are not supported.");
    }
    SocketUrl result;
    result.secure = secure;
    result.host.assign(parts.lpszHostName, parts.dwHostNameLength);
    result.port = parts.nPort;
    result.path = std::wstring(parts.lpszUrlPath, parts.dwUrlPathLength) + std::wstring(parts.lpszExtraInfo, parts.dwExtraInfoLength);
    if (const auto hash = result.path.find(L'#'); hash != std::wstring::npos) {
      result.path.resize(hash);
    }
    if (result.path.empty()) {
      result.path = L"/";
    }
    return result;
  }

} // namespace detail

using detail::SocketState;

HybridWebSocket::HybridWebSocket(const std::string& url) {
  auto target = detail::parseSocketUrl(url);
  _state = std::make_shared<SocketState>();
  _state->transport = std::make_shared<detail::Transport>(std::move(target.host), target.port, target.secure, std::move(target.path));
  _state->transport->state = _state;
  if (!_state->transport->start()) {
    // Created while the runtime is being torn down: closed from the start, without calling into JS.
    _state->finish(detail::failure(detail::kTeardownMessage), false);
  }
}

HybridWebSocket::~HybridWebSocket() {
  auto state = std::move(_state);
  if (state == nullptr) {
    return;
  }
  if (detail::onUIThread()) {
    state->shutdown(false);
    return;
  }
  // Released by the garbage collector off the JS thread: its JS callbacks are released on the JS thread.
  auto transport = state->transport;
  if (!nitro::windows::enqueueOnUIThread([state] { state->shutdown(false); })) {
    transport->abort();
  }
}

Promise<void> HybridWebSocket::send(const std::variant<ArrayBuffer, std::string>& data) {
  return _state->send(data);
}

void HybridWebSocket::close() {
  _state->shutdown(true);
}

void HybridWebSocket::dispose() {
  close();
}

ListenerSubscription HybridWebSocket::addOnOpenedListener(const Callback<void()>& listener) {
  auto state = _state;
  if (state->opened && !state->closed) {
    SocketState::invoke(listener);
  }
  return state->subscribe(&SocketState::openedListeners, listener);
}

ListenerSubscription HybridWebSocket::addOnClosedListener(const Callback<void()>& listener) {
  auto state = _state;
  if (state->closed) {
    SocketState::invoke(listener);
  }
  return state->subscribe(&SocketState::closedListeners, listener);
}

ListenerSubscription HybridWebSocket::addOnErrorListener(const Callback<void(const std::exception_ptr&)>& listener) {
  auto state = _state;
  if (state->terminalError != nullptr) {
    SocketState::invoke(listener, state->terminalError);
  }
  return state->subscribe(&SocketState::errorListeners, listener);
}

ListenerSubscription HybridWebSocket::addOnMessageReceivedListener(const Callback<void(const std::variant<ArrayBuffer, std::string>&)>& listener) {
  auto state = _state;
  auto subscription = state->subscribe(&SocketState::messageListeners, listener);
  state->observedMessages = true;
  auto messages = std::move(state->buffered);
  state->buffered.clear();
  state->bufferedSize = 0;
  for (const auto& message : messages) {
    if (state->closed) {
      break;
    }
    SocketState::invoke(listener, message);
  }
  return subscription;
}

} // namespace margelo::nitro::networking
