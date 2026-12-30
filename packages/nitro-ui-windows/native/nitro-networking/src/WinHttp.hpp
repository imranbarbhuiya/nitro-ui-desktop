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
#include <NitroWindows/Utf8.hpp>
#include <exception>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <string>

namespace margelo::nitro::networking::detail {

using windows::narrow;
using windows::widen;
std::string lowercase(std::string text);

/**
 `url` as WinHTTP can send it, or nullopt when its host cannot be valid: a scheme and `//`, a non-empty host without
 spaces or control characters (an IPv6 literal in brackets), and the path, query and fragment with spaces, control
 characters, non-ASCII and the other characters URLs may not contain percent-encoded, as URLSession and browsers do.
 */
std::optional<std::string> normalizeUrl(const std::string& url);

/** What WinHTTP connects to and asks for. */
struct CrackedUrl {
  std::wstring host;
  INTERNET_PORT port = 0;
  bool secure = false;
  /** Without the fragment, which never goes to the server; "/" when the URL has neither. */
  std::wstring pathAndQuery;
  /** A user name or password in the URL, which the caller refuses. */
  bool hasCredentials = false;
};

/** The parts of an http or https URL (see `normalizeUrl`); nullopt for anything else. */
std::optional<CrackedUrl> crackUrl(const std::wstring& url);

/** A response header (`WINHTTP_QUERY_*`), or nullopt when it is missing. */
std::optional<std::wstring> queryString(HINTERNET request, DWORD info);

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
 server offers it, gzip and deflate decoding, and TLS 1.2 or 1.3 only (TLS 1.2 only where the system's WinHTTP has no
 TLS 1.3). Opened on first use. Any thread.
 */
HINTERNET session();

/**
 What every request handle (fetch, a FormData file download, a WebSocket upgrade) gets before it is sent: WinHTTP never
 answers an authentication challenge itself, so it never sends the user's Windows credentials (NTLM, Negotiate) to any
 host, and a 401 or 407 reaches JS instead. `alsoDisable` adds other `WINHTTP_DISABLE_*` features to the same call.
 Returns the Win32 error, or ERROR_SUCCESS: the request must not be sent then.

 The autologon policy alone is not enough: with `WINHTTP_AUTOLOGON_SECURITY_LEVEL_HIGH` on the request (and on the
 session), WinHTTP on Windows 11 build 26300 still answered an NTLM challenge from `localhost` and `127.0.0.1` with an
 NTLM token. Disabling its authentication handling stops that.
 */
DWORD restrictRequest(HINTERNET request, DWORD alsoDisable = 0);

/**
 `WinHttpOpenRequest` (no referrer, default accept types), counted: the networking diagnostics compare the requests
 opened here with those `restrictRequest` restricted, so a path that opens a request and skips the policy shows.
 */
HINTERNET openRequest(HINTERNET connect, const wchar_t* verb, const wchar_t* path, DWORD flags);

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
/**
 Tracks `work` until it is destroyed; see `startWorker`. Returns false, tracking nothing, while a runtime is being torn
 down (from the teardown hook until the host's queue runs again): the caller refuses the work with `kTeardownMessage`.
 */
[[nodiscard]] bool track(const std::shared_ptr<Abortable>& work);

} // namespace margelo::nitro::networking::detail
