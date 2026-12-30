#pragma once
// HTTP for the dev tools: the bundle downloads and the dev server's /symbolicate and /open-in-editor. Through the
// WinHTTP session fetch uses (TLS 1.2 or later, the system's certificate checks), with fetch's request policy (the
// user's Windows credentials are never sent) and no redirects at all.

#include <atomic>
#include <cstdint>
#include <filesystem>
#include <functional>
#include <mutex>
#include <optional>
#include <string>
#include <vector>

namespace margelo::nitro::dev {

struct HttpResult {
  /** The HTTP status, or 0 when there was no response; `error` says why. */
  int status = 0;
  std::string error;
  /** No server answered at the address, as when none runs there or the network is down. */
  bool unreachable = false;
  /** The response's ETag, without quotes. */
  std::string etag;
};

/**
 An http or https URL with a host, lowercase scheme, without a trailing slash and with an `@` in its path as `%40`, as
 the launcher stores, shows and copies it; nullopt
 otherwise, and for one with a user name or password, a query or a fragment, a backslash, a space or a control
 character, or a port that is not 1 to 5 digits up to 65535. An address without a scheme is http.
 */
std::optional<std::string> serverURL(const std::string& input);
/**
 `input` to show, with what may be its user name and password as `***`, by the rule `run` follows (redactServerURL in
 runApp.ts): the text after a scheme at the start (or a leading `//`, or from the start) up to the last `@` or `%40`;
 or, when that `@` comes after a `/`, `?` or `#` that ends a plain host and port, everything after that delimiter
 (`http://127.0.0.1:1/***`). Every message that names a server address prints it through this. A `%40` counts as an
 `@` because serverURL stores an `@` in the path as one: `http://admin:1234/secret@host:7000` is stored as
 `http://admin:1234/secret%40host:7000` and still shows as `http://admin:1234/***`.
 */
std::string redactedServerURL(const std::string& input);
/** `input` without what `redactedServerURL` hides: for the launcher's address box (its host and port, after a host). */
std::string serverURLWithoutUserInfo(const std::string& input);
/** `serverURL` + `/` + `path`, for an address `serverURL` returned (no trailing slash) and a path without a leading one. */
std::string joinURL(const std::string& serverURL, const std::string& path);

/** Ends the requests made with it: a newer load superseded the one they were for. Any thread. */
class Cancellation {
public:
  void cancel();
  bool cancelled() const;
  /** Runs `abort` when cancelled. False, without running it, if it already is: the request must not start. */
  bool onCancel(std::function<void()> abort);

private:
  mutable std::mutex _mutex;
  bool _cancelled = false;
  std::vector<std::function<void()>> _aborts;
};

/** GETs `url` into `file` (at most `maxBytes`), until `cancellation` (if any) ends it. Blocks: call on a worker (`runWorker`). */
HttpResult download(const std::string& url, const std::filesystem::path& file, uint32_t timeoutMs, uint64_t maxBytes,
                    Cancellation* cancellation = nullptr);
/** GETs `url` into `response` (at most `maxBytes`), with `headers` as lines that end in CRLF. Blocks: call on a worker. */
HttpResult get(const std::string& url, const std::string& headers, std::string& response, uint32_t timeoutMs, uint64_t maxBytes,
               Cancellation* cancellation = nullptr);
/** POSTs `body` and reads the response into `response` (at most `maxBytes`). Blocks: call on a worker. */
HttpResult post(const std::string& url, const std::string& contentType, const std::string& body, std::string& response, uint32_t timeoutMs,
                uint64_t maxBytes);

/**
 Runs `work` on a new thread that `stopWorkers` cancels and waits for. False, running nothing, once stopping or when no
 thread could start.
 */
bool runWorker(std::function<void()> work);
/** For the dev loop test: while set, `runWorker` starts nothing and returns false, as when no thread can start. */
void refuseWorkersForTest(bool refuse);
/** Aborts every request in flight and waits (up to a few seconds) for the workers to return. UI thread, at exit. */
void stopWorkers();
/** How many dev requests were opened and how many got the request policy; the self-test compares them. */
struct HttpStats {
  uint64_t opened = 0;
  uint64_t restricted = 0;
  uint64_t workersRunning = 0;
  /** Downloads a newer load ended (or kept from starting). */
  uint64_t superseded = 0;
};
HttpStats httpStats();

} // namespace margelo::nitro::dev
