#pragma once
// HTTP for the dev tools: the bundle downloads and the dev server's /symbolicate and /open-in-editor. Through the
// WinHTTP session fetch uses (TLS 1.2 or later, the system's certificate checks), with fetch's request policy (the
// user's Windows credentials are never sent) and no redirects at all.

#include <atomic>
#include <cstdint>
#include <filesystem>
#include <functional>
#include <optional>
#include <string>

namespace margelo::nitro::dev {

struct HttpResult {
  /** The HTTP status, or 0 when there was no response; `error` says why. */
  int status = 0;
  std::string error;
};

/** An http or https URL with a host, lowercase scheme, as the launcher stores it; nullopt otherwise. */
std::optional<std::string> serverURL(const std::string& input);
/** `serverURL` + `/` + `path`, without doubling the slash. */
std::string joinURL(const std::string& serverURL, const std::string& path);

/** GETs `url` into `file` (at most `maxBytes`). Blocks: call on a worker (`runWorker`). */
HttpResult download(const std::string& url, const std::filesystem::path& file, uint32_t timeoutMs, uint64_t maxBytes);
/** POSTs `body` and reads the response into `response` (at most `maxBytes`). Blocks: call on a worker. */
HttpResult post(const std::string& url, const std::string& contentType, const std::string& body, std::string& response, uint32_t timeoutMs,
                uint64_t maxBytes);

/** Runs `work` on a new thread that `stopWorkers` cancels and waits for. False, running nothing, once stopping. */
bool runWorker(std::function<void()> work);
/** Aborts every request in flight and waits (up to a few seconds) for the workers to return. UI thread, at exit. */
void stopWorkers();
/** How many dev requests were opened and how many got the request policy; the self-test compares them. */
struct HttpStats {
  uint64_t opened = 0;
  uint64_t restricted = 0;
  uint64_t workersRunning = 0;
};
HttpStats httpStats();

} // namespace margelo::nitro::dev
