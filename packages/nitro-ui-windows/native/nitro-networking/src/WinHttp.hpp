#pragma once
// The WinHTTP plumbing fetch and WebSocket share: a process-wide session that follows the system proxy settings and
// trusts the Windows certificate store, a handle a worker thread blocks on that another thread can abort, and the
// worker threads, which a reload or the exit cancels and waits for.

#include <windows.h>
#include <winhttp.h>
// Windows headers define these as macros; nitro-networking's generated enums have members with the same names
// (`RequestMethod::DELETE`, `ResponseType::ERROR`, `ResponseType::OPAQUE`). The networking sources use none of the macros.
#undef DELETE
#undef ERROR
#undef OPAQUE
#include <exception>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <string>

namespace margelo::nitro::networking::detail {

std::wstring widen(const std::string& text);
std::string narrow(const std::wstring& text);
std::string lowercase(std::string text);

/**
 `url` as WinHTTP can send it, or nullopt when its host cannot be valid: a scheme and `//`, a non-empty host without
 spaces or control characters (an IPv6 literal in brackets), and the path, query and fragment with spaces, control
 characters, non-ASCII and the other characters URLs may not contain percent-encoded, as URLSession and browsers do.
 */
std::optional<std::string> normalizeUrl(const std::string& url);

/** The message a WinHTTP or Win32 error code rejects with: the wording URLSession uses for the same failure, where one exists. */
std::string errorMessage(DWORD code);
/** A `std::runtime_error` with `errorMessage(code)`. */
std::exception_ptr networkError(DWORD code);
std::exception_ptr failure(const std::string& message);

/** The message a request or socket the app cancelled rejects with. */
inline constexpr const char* kCancelledMessage = "The request was canceled.";
/** The message work cancelled by a runtime reload or the app's exit rejects with. */
inline constexpr const char* kTeardownMessage = "The request was canceled: the JS runtime is reloading or the app is exiting.";

/**
 The process's WinHTTP session: automatic proxy (the system's proxy settings, WPAD and PAC scripts), HTTP/2 where the
 server offers it, gzip, deflate and brotli decoding where the system supports it. Opened on first use. Any thread.
 */
HINTERNET session();

/**
 A WinHTTP handle that one worker thread makes blocking calls on and any thread may abort. Aborting while the worker is
 inside a call closes the handle, which makes that call fail; otherwise the worker sees `aborted()` before its next
 call. The worker closes the handle itself in every other case, so no handle is closed twice or used after closing.
 */
class AbortableHandle {
public:
  AbortableHandle() = default;
  AbortableHandle(const AbortableHandle&) = delete;
  AbortableHandle& operator=(const AbortableHandle&) = delete;
  ~AbortableHandle();

  /** Worker: takes ownership of `handle` (closes it at once if already aborted). Closes the previous one. */
  void reset(HINTERNET handle);
  /** Worker: runs `call` with the handle unless aborted; returns false then, or if the handle is null. */
  bool run(const std::function<BOOL(HINTERNET)>& call);
  /** Worker: closes the handle unless an abort already did. */
  void close();
  /** Any thread. */
  void abort();
  bool aborted() const;
  /** The handle, for calls that do not block (setting options, querying headers). Worker only. */
  HINTERNET get() const;

private:
  mutable std::mutex _mutex;
  HINTERNET _handle = nullptr;
  bool _inCall = false;
  bool _aborted = false;
  bool _closedByAbort = false;
};

/** Native work a reload or the exit cancels: requests and sockets. */
class Abortable {
public:
  virtual ~Abortable() = default;
  /** Cancels the work and settles its callbacks with `kTeardownMessage`. Any thread. */
  virtual void abortForTeardown() = 0;
};

/**
 Runs `work` on a new worker thread. Before the host destroys a runtime (reload, exit), every tracked `Abortable` is
 aborted and the workers are waited for (up to a few seconds), so none outlives the runtime it reports to.
 */
void startWorker(std::function<void()> work);
/** Tracks `work` until it is destroyed; see `startWorker`. */
void track(const std::shared_ptr<Abortable>& work);
/** Worker threads still running. */
size_t runningWorkers();

} // namespace margelo::nitro::networking::detail
