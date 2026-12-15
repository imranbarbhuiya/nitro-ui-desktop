#pragma once
#include <NitroUINetworking/HybridFetchCancellationSpec.hpp>
#include <NitroUINetworking/HybridNetworkingSpec.hpp>
#include <NitroUINetworking/HybridResponseSpec.hpp>
#include <NitroUINetworking/RequestOptions.hpp>
#include <memory>
#include <optional>
#include <string>

namespace margelo::nitro::networking {

/**
 `fetch` on WinHTTP, from a worker thread per request: the system proxy settings and certificate store, HTTP/2,
 decompression, cookies kept for the process (unless `handleCookies` is false), redirects followed as URLSession does
 (up to 20; credentials dropped on a cross-origin redirect), and a 60 s timeout for connecting, sending and each wait
 for data. The promise resolves once the response head arrives; the body keeps downloading. A reload or the exit
 cancels every request.
 */
class HybridNetworking final : public HybridNetworkingSpec {
public:
  HybridNetworking() = delete;
  static Promise<std::shared_ptr<HybridResponseSpec>> fetch(const std::string& url, const std::optional<RequestOptions>& options,
                                                            const std::optional<std::shared_ptr<HybridFetchCancellationSpec>>& cancellation);
};

} // namespace margelo::nitro::networking
