#if DEBUG
import Foundation

/// The scripts a Debug runtime can run from a server or its local cache.
public enum DevBundleLoad {
  case ready(client: URL, app: URL, fromCache: Bool)
  case buildError(client: URL, title: String, message: String)
}

struct DevServerBuildError: Decodable {
  let title: String
  let message: String
}
#endif
