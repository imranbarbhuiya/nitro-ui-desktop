// The networking tests' loopback server (test-server/server.ts) for the self-test: started with Bun, read for its ports,
// and stopped with the app. See TestServer.cpp.
#pragma once

#include <windows.h>

#include <optional>
#include <string>
#include <utility>

namespace selftest {

class TestServer {
public:
  TestServer() = default;
  TestServer(const TestServer&) = delete;
  TestServer& operator=(const TestServer&) = delete;
  ~TestServer();

  /**
   Starts `bun test-server/server.ts` (the app's project folder is found above the executable): in a job object that
   kills it when the app goes, with its standard input held open by the app (the server exits when it closes). Returns
   empty, or why it did not start.
   */
  std::string start();
  /** The server's HTTP and raw-headers ports, once it printed them; what it printed so far goes to `output`. */
  std::optional<std::pair<int, int>> ports(std::string* output = nullptr) const;
  /** Whether the process still runs. */
  bool running() const;
  /** Closes its standard input, waits up to `waitMs` for it to exit, and kills what is left. */
  void stop(DWORD waitMs = 3000);

private:
  HANDLE _process = nullptr;
  HANDLE _job = nullptr;
  HANDLE _input = nullptr;
  HANDLE _output = nullptr;
  std::wstring _outputPath;
};

/** A response to `loopbackGet`: the status and body, or the error. */
struct LoopbackResponse {
  int status = 0;
  std::string body;
  std::string error;
};

/** A synchronous GET of http://127.0.0.1:`port``path`, through WinHTTP with no proxy, giving up after `timeoutMs`. */
LoopbackResponse loopbackGet(int port, const std::wstring& path, int timeoutMs);

} // namespace selftest
