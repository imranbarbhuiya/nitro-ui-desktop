import Foundation
import Network

extension SelfTestRunner {
  /// `fetch` regressions, against an HTTP server on this Mac's loopback interface.
  func runNetworkingFixesChecks() async {
    guard let server = await LoopbackHTTPServer.start() else {
      record("networkingFixes.cookies", passed: false, detail: "Could not start the loopback HTTP server")
      return
    }
    defer { server.stop() }
    await runCookieChecks(port: server.port)
    await runRedirectOmitsStoredCookiesCheck(port: server.port)
    await runCrossOriginCookieHeaderCheck(port: server.port)
  }

  /// Responses store cookies in `HTTPCookieStorage.shared` and later requests send them, as on iOS.
  /// `credentials: 'omit'` (`handleCookies: false` underneath) neither stores nor sends them.
  private func runCookieChecks(port: UInt16) async {
    let base = "http://localhost:\(port)"
    clearCookies(port: port)
    defer { clearCookies(port: port) }
    let result = await fetchSequence(
      """
      const omit = { credentials: 'omit' }
      results.setOmitted = await (await fetch('\(base)/set', omit)).text()
      results.afterOmittedSet = await (await fetch('\(base)/echo')).text()
      results.set = await (await fetch('\(base)/set')).text()
      results.afterSet = await (await fetch('\(base)/echo')).text()
      results.omitted = await (await fetch('\(base)/echo', omit)).text()
      """,
      expectedKeys: 5
    )
    let cookie = "nitro_selftest=1"
    record(
      "networkingFixes.cookies",
      passed: result["setOmitted"] == "ok" && result["afterOmittedSet"] == "none" && result["set"] == "ok"
        && result["afterSet"] == cookie && result["omitted"] == "none",
      detail: "\(result.sorted { $0.key < $1.key })"
    )
  }

  /// `credentials: 'omit'` also holds after a redirect: the redirected request doesn't send stored cookies either.
  private func runRedirectOmitsStoredCookiesCheck(port: UInt16) async {
    let base = "http://localhost:\(port)"
    clearCookies(port: port)
    defer { clearCookies(port: port) }
    let result = await fetchSequence(
      """
      results.set = await (await fetch('\(base)/set')).text()
      results.redirected = await (await fetch('\(base)/redirect?to=/echo')).text()
      results.omitted = await (await fetch('\(base)/redirect?to=/echo', { credentials: 'omit' })).text()
      """,
      expectedKeys: 3
    )
    record(
      "networkingFixes.redirectOmitsStoredCookies",
      passed: result["set"] == "ok" && result["redirected"] == "nitro_selftest=1" && result["omitted"] == "none",
      detail: "\(result.sorted { $0.key < $1.key })"
    )
  }

  /// A `Cookie` header passed to `fetch` stays on its origin: a redirect to another origin drops it, as it drops
  /// `Authorization`.
  private func runCrossOriginCookieHeaderCheck(port: UInt16) async {
    // 127.0.0.1 and localhost are different origins on the same server.
    let target = "http://localhost:\(port)/echo"
    let encoded = target.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? target
    let result = await fetchSequence(
      """
      const init = { credentials: 'omit', headers: { Cookie: 'manual=1' } }
      results.sameOrigin = await (await fetch('http://127.0.0.1:\(port)/echo', init)).text()
      results.crossOrigin = await (await fetch('http://127.0.0.1:\(port)/redirect?to=\(encoded)', init)).text()
      """,
      expectedKeys: 2
    )
    record(
      "networkingFixes.crossOriginDropsCookieHeader",
      passed: result["sameOrigin"] == "manual=1" && result["crossOrigin"] == "none",
      detail: "\(result.sorted { $0.key < $1.key })"
    )
  }

  /// Runs `body`, an async JavaScript snippet that fills `results`, and waits up to 5 seconds for `expectedKeys` entries.
  private func fetchSequence(_ body: String, expectedKeys: Int) async -> [String: String] {
    _ = evalJS(
      """
      (() => {
        const results = {}
        globalThis.__nitroFetchResults = results
        ;(async () => {
          \(body)
        })().catch((error) => { results.error = String(error && error.message ? error.message : error) })
        return 'ok'
      })()
      """
    )
    var result: [String: String] = [:]
    for _ in 0 ..< 500 {
      await sleepMs(10)
      guard let raw = evalJS("JSON.stringify(globalThis.__nitroFetchResults ?? {})"),
            let data = raw.data(using: .utf8),
            let parsed = try? JSONSerialization.jsonObject(with: data) as? [String: String] else { continue }
      result = parsed
      if result.count >= expectedKeys || result["error"] != nil { break }
    }
    _ = evalJS("globalThis.__nitroFetchResults = undefined; 'ok'")
    return result
  }

  private func clearCookies(port: UInt16) {
    let storage = HTTPCookieStorage.shared
    for host in ["localhost", "127.0.0.1"] {
      guard let url = URL(string: "http://\(host):\(port)/") else { continue }
      for cookie in storage.cookies(for: url) ?? [] {
        storage.deleteCookie(cookie)
      }
    }
  }
}

/// A minimal HTTP/1.1 server on the loopback interface. Each connection carries one request.
///
/// - `/set` sets the cookie `nitro_selftest=1`.
/// - `/echo` returns the request's `Cookie` header, or `none`.
/// - `/redirect?to=<url>` answers with a 302 to `url`.
private final class LoopbackHTTPServer: @unchecked Sendable {
  private let listener: NWListener
  private let queue = DispatchQueue(label: "nitro.selftest.http")
  private(set) var port: UInt16 = 0

  private init(listener: NWListener) {
    self.listener = listener
  }

  static func start() async -> LoopbackHTTPServer? {
    let parameters = NWParameters.tcp
    parameters.requiredLocalEndpoint = NWEndpoint.hostPort(host: .ipv4(.loopback), port: .any)
    guard let listener = try? NWListener(using: parameters) else { return nil }
    let server = LoopbackHTTPServer(listener: listener)
    listener.newConnectionHandler = { connection in
      server.handle(connection)
    }
    let started: Bool = await withCheckedContinuation { continuation in
      // The handler runs on the server's serial queue, which owns `resumed`.
      let resumed = ResumeFlag()
      listener.stateUpdateHandler = { state in
        guard !resumed.isSet else { return }
        switch state {
        case .ready:
          resumed.isSet = true
          continuation.resume(returning: true)
        case .failed, .cancelled:
          resumed.isSet = true
          continuation.resume(returning: false)
        default:
          break
        }
      }
      listener.start(queue: server.queue)
    }
    guard started, let port = listener.port?.rawValue else {
      listener.cancel()
      return nil
    }
    server.port = port
    return server
  }

  func stop() {
    listener.cancel()
  }

  private func handle(_ connection: NWConnection) {
    connection.start(queue: queue)
    receive(on: connection, buffer: Data())
  }

  private func receive(on connection: NWConnection, buffer: Data) {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 64 * 1024) { [weak self] data, _, isComplete, error in
      guard let self else { return }
      var request = buffer
      if let data { request.append(data) }
      if let end = request.range(of: Data("\r\n\r\n".utf8)) {
        let head = String(decoding: request[..<end.lowerBound], as: UTF8.self)
        self.respond(to: head, on: connection)
      } else if isComplete || error != nil {
        connection.cancel()
      } else {
        self.receive(on: connection, buffer: request)
      }
    }
  }

  private func respond(to head: String, on connection: NWConnection) {
    let lines = head.components(separatedBy: "\r\n")
    let target = lines.first?.split(separator: " ").dropFirst().first.map(String.init) ?? "/"
    let components = URLComponents(string: target)
    let cookie = lines.dropFirst().first { $0.lowercased().hasPrefix("cookie:") }
      .map { String($0.dropFirst("cookie:".count)).trimmingCharacters(in: .whitespaces) }

    var status = "200 OK"
    var headers: [String] = []
    var body = "ok"
    switch components?.path {
    case "/set":
      headers.append("Set-Cookie: nitro_selftest=1; Path=/")
    case "/echo":
      body = cookie ?? "none"
    case "/redirect":
      status = "302 Found"
      headers.append("Location: \(components?.queryItems?.first { $0.name == "to" }?.value ?? "/")")
      body = ""
    default:
      status = "404 Not Found"
      body = "not found"
    }
    let bodyData = Data(body.utf8)
    headers += ["Content-Type: text/plain", "Content-Length: \(bodyData.count)", "Connection: close"]
    let response = "HTTP/1.1 \(status)\r\n\(headers.joined(separator: "\r\n"))\r\n\r\n"
    connection.send(content: Data(response.utf8) + bodyData, completion: .contentProcessed { _ in
      connection.cancel()
    })
  }
}

private final class ResumeFlag: @unchecked Sendable {
  var isSet = false
}
