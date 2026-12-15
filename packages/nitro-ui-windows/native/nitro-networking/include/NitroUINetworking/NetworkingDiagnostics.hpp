#pragma once
// Counters for tests and diagnostics: what fetch and WebSocket keep alive, and how their WinHTTP handles are set up.

#include <cstddef>
#include <cstdint>

namespace margelo::nitro::networking::diagnostics {

/** fetch requests alive: from `fetch` until their worker ended and nothing (a Response, a pending read) holds them. */
size_t liveFetchTasks();

/** Networking worker threads still running. */
size_t runningWorkers();

/** The `WINHTTP_FLAG_SECURE_PROTOCOL_*` set the session accepts, or 0 before the first request opened it. */
uint32_t secureProtocols();

/** WinHTTP request handles opened (fetch, FormData file downloads, WebSocket upgrades), and how many of them got
 `WINHTTP_AUTOLOGON_SECURITY_LEVEL_HIGH` and `WINHTTP_DISABLE_AUTHENTICATION`: a handle that did not is closed unsent. */
struct RequestPolicyStats {
  size_t opened = 0;
  size_t restricted = 0;
};
RequestPolicyStats requestPolicyStats();

} // namespace margelo::nitro::networking::diagnostics
