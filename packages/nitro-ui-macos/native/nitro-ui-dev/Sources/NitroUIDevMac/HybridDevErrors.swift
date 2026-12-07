import Foundation
import NitroModules

final class HybridDevErrors: HybridDevErrorsSpec {
  static func setOnReload(onReload: (any Callback<(), Void>)?) throws {
    MainActor.assumeIsolated {
      #if DEBUG
      ErrorSheet.shared.onReload = onReload.map { callback in { callback.callAndForget(()) } }
      if onReload != nil { DevShortcuts.shared.install() }
      #endif
    }
  }

  static func configure(serverURL: String) throws {
    try MainActor.assumeIsolated {
      #if DEBUG
      guard let url = URL(string: serverURL), let scheme = url.scheme?.lowercased(),
            scheme == "http" || scheme == "https", url.host != nil else {
        throw URLError(.badURL)
      }
      ErrorSheet.shared.serverURL = url
      #endif
    }
  }

  static func show(message: String, title: String) throws {
    MainActor.assumeIsolated {
      #if DEBUG
      ErrorSheet.shared.show(message, title: title)
      #endif
    }
  }

  static func hide() throws {
    MainActor.assumeIsolated {
      #if DEBUG
      ErrorSheet.shared.hide()
      #endif
    }
  }

  static func showBuildError(title: String, message: String) throws {
    MainActor.assumeIsolated {
      #if DEBUG
      ErrorSheet.shared.showBuildError(message, title: title)
      #endif
    }
  }

  static func hideBuildError() throws {
    MainActor.assumeIsolated {
      #if DEBUG
      ErrorSheet.shared.hideBuildError()
      #endif
    }
  }
}
