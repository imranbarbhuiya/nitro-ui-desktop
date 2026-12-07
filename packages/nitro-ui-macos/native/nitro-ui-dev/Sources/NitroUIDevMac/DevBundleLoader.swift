#if DEBUG
import Foundation

/// Downloads Debug scripts to local files so Hermes can map them without a JS string copy.
public enum DevBundleLoader {
  public static func load(from serverURL: String, useSavedBundle: Bool) async throws -> DevBundleLoad {
    guard let base = URL(string: serverURL), let scheme = base.scheme?.lowercased(),
          scheme == "http" || scheme == "https", base.host != nil else {
      throw URLError(.badURL)
    }
    if useSavedBundle, let saved = SavedBundles.files(from: serverURL) {
      return .ready(client: saved.client, app: saved.app, fromCache: true)
    }

    do {
      let (client, clientStatus) = try await download(base.appendingPathComponent("client.js"), timeout: 8)
      guard clientStatus == 200 else {
        discard(client)
        throw URLError(.badServerResponse)
      }
      do {
        let appURL = base.appendingPathComponent("app.js").appending(queryItems: [URLQueryItem(name: "platform", value: "ios")])
        let (app, appStatus) = try await download(appURL, timeout: 60)
        if appStatus == 500 {
          defer { discard(app) }
          let error = try JSONDecoder().decode(DevServerBuildError.self, from: Data(contentsOf: app))
          return .buildError(client: client, title: error.title, message: error.message)
        }
        guard appStatus == 200 else {
          discard(app)
          throw URLError(.badServerResponse)
        }
        return .ready(client: client, app: app, fromCache: false)
      } catch {
        discard(client)
        throw error
      }
    } catch {
      if Task.isCancelled == false,
         useSavedBundle,
         let urlError = error as? URLError,
         [.timedOut, .cannotFindHost, .cannotConnectToHost, .networkConnectionLost, .notConnectedToInternet, .dnsLookupFailed].contains(urlError.code),
         let saved = SavedBundles.files(from: serverURL) {
        return .ready(client: saved.client, app: saved.app, fromCache: true)
      }
      throw error
    }
  }

  /// Saves both scripts only after Hermes has run the app successfully.
  public static func save(_ load: DevBundleLoad, from serverURL: String) async throws {
    guard case .ready(let client, let app, false) = load else { return }
    defer { discard(client); discard(app) }
    try SavedBundles.save(client: client, app: app, from: serverURL)
  }

  public static func discard(_ load: DevBundleLoad) {
    switch load {
    case .ready(let client, let app, let fromCache):
      if fromCache == false { discard(client); discard(app) }
    case .buildError(let client, _, _):
      discard(client)
    }
  }

  private static func download(_ url: URL, timeout: TimeInterval) async throws -> (URL, Int) {
    var request = URLRequest(url: url)
    request.timeoutInterval = timeout
    request.cachePolicy = .reloadIgnoringLocalCacheData
    let (temporary, response) = try await URLSession.shared.download(for: request)
    try Task.checkCancellation()
    guard let status = (response as? HTTPURLResponse)?.statusCode else {
      throw URLError(.badServerResponse)
    }
    let file = FileManager.default.temporaryDirectory
      .appendingPathComponent(UUID().uuidString).appendingPathExtension("js")
    try FileManager.default.moveItem(at: temporary, to: file)
    return (file, status)
  }

  private static func discard(_ file: URL) {
    try? FileManager.default.removeItem(at: file)
  }
}
#endif
