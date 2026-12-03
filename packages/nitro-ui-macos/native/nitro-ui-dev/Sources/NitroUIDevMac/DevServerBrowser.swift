#if DEBUG
import Foundation
import Network

/// Discovers nearby NitroUI dev servers advertised over Bonjour (`_nitroui._tcp`).
@MainActor
final class DevServerBrowser {
  struct Server {
    let name: String
    let url: String
  }

  var onChange: (([Server]) -> Void)?

  private var browser: NWBrowser?
  private var connections: [NWEndpoint: NWConnection] = [:]
  private var servers: [NWEndpoint: Server] = [:]

  func start() {
    guard browser == nil else { return }
    let nwBrowser = NWBrowser(for: .bonjour(type: "_nitroui._tcp", domain: "local."), using: .tcp)
    nwBrowser.browseResultsChangedHandler = { [weak self] results, _ in
      MainActor.assumeIsolated {
        self?.update(results)
      }
    }
    nwBrowser.start(queue: .main)
    browser = nwBrowser
  }

  func stop() {
    browser?.cancel()
    browser = nil
    connections.values.forEach { $0.cancel() }
    connections.removeAll()
  }

  private func update(_ results: Set<NWBrowser.Result>) {
    let visible = Set(results.map(\.endpoint))
    for endpoint in Array(servers.keys) where !visible.contains(endpoint) { servers.removeValue(forKey: endpoint) }
    for endpoint in Array(connections.keys) where !visible.contains(endpoint) { connections.removeValue(forKey: endpoint)?.cancel() }

    for result in results {
      let endpoint = result.endpoint
      guard servers[endpoint] == nil, connections[endpoint] == nil,
            case let .service(name, _, _, _) = endpoint else { continue }
      let connection = NWConnection(to: endpoint, using: .tcp)
      connections[endpoint] = connection
      connection.stateUpdateHandler = { [weak self, weak connection] state in
        MainActor.assumeIsolated {
          guard let self, let connection else { return }
          switch state {
          case .ready:
            if case let .hostPort(host, port) = connection.currentPath?.remoteEndpoint {
              let hostName = String(describing: host)
              var address = URLComponents()
              address.scheme = "http"
              address.host = hostName.contains(":")
                ? "[\(hostName.replacingOccurrences(of: "%", with: "%25"))]"
                : String(hostName.prefix(while: { $0 != "%" }))
              address.port = Int(port.rawValue)
              if let url = address.url?.absoluteString {
                self.servers[endpoint] = Server(name: name, url: url)
                self.publish()
              }
            }
            self.connections.removeValue(forKey: endpoint)
            connection.cancel()
          case .failed:
            self.connections.removeValue(forKey: endpoint)
            connection.cancel()
          default:
            break
          }
        }
      }
      connection.start(queue: .main)
    }
    publish()
  }

  private func publish() {
    onChange?(servers.values.sorted { $0.name < $1.name })
  }
}
#endif
