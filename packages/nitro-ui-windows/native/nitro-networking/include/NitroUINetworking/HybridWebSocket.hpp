#pragma once
#include <NitroUINetworking/HybridWebSocketSpec.hpp>
#include <memory>

namespace margelo::nitro::networking {

namespace detail {
  class SocketState;
}

/**
 A WebSocket on WinHTTP's WebSocket API: the system proxy settings, the Windows certificate store and TLS stack, as
 for `fetch`. Its listeners and state belong to the JS thread; the connection runs on worker threads.
 */
class HybridWebSocket final : public HybridWebSocketSpec {
public:
  /** Throws for anything but an absolute `ws://` or `wss://` URL. Starts connecting. */
  explicit HybridWebSocket(const std::string& url);
  /** Closes the connection without notifying listeners. */
  ~HybridWebSocket() override;

  Promise<void> send(const std::variant<ArrayBuffer, std::string>& data) override;
  void close() override;
  void dispose() override;
  ListenerSubscription addOnOpenedListener(const Callback<void()>& listener) override;
  ListenerSubscription addOnMessageReceivedListener(const Callback<void(const std::variant<ArrayBuffer, std::string>&)>& listener) override;
  ListenerSubscription addOnClosedListener(const Callback<void()>& listener) override;
  ListenerSubscription addOnErrorListener(const Callback<void(const std::exception_ptr&)>& listener) override;

private:
  std::shared_ptr<detail::SocketState> _state;
};

} // namespace margelo::nitro::networking
