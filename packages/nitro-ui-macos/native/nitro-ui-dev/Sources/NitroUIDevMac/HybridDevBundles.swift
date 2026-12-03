import NitroModules

// JSRuntime runs JavaScript on the main thread, so Nitro calls these synchronous methods there.
final class HybridDevBundles: HybridDevBundlesSpec {
  static func getServerURL() throws -> String {
    try MainActor.assumeIsolated {
      #if DEBUG
      guard let url = DevSession.shared.session?.serverURL else {
        throw RuntimeError("No Debug server is selected.")
      }
      return url
      #else
      throw RuntimeError("Debug bundles are unavailable in Release.")
      #endif
    }
  }

  static func isSavedBundle() throws -> Bool {
    MainActor.assumeIsolated {
      #if DEBUG
      return DevSession.shared.session?.fromCache ?? false
      #else
      return false
      #endif
    }
  }

  static func hasAppBundle() throws -> Bool {
    MainActor.assumeIsolated {
      #if DEBUG
      return DevSession.shared.session?.appLoaded ?? false
      #else
      return false
      #endif
    }
  }

  static func showLauncher(onOpen: any Callback<(String, Bool), Void>, onClose: (any Callback<(), Void>)?) throws {
    MainActor.assumeIsolated {
      #if DEBUG
      Launcher.shared.show(
        onOpen: { onOpen.callAndForget(($0, $1)) },
        onClose: onClose.map { callback in { callback.callAndForget(()) } }
      )
      #endif
    }
  }

  static func openAfterRestart(serverURL: String, useSavedBundle: Bool) throws {
    MainActor.assumeIsolated {
      #if DEBUG
      DevSession.shared.pendingServer = (serverURL, useSavedBundle)
      #endif
    }
  }

  static func hideLauncher() throws {
    MainActor.assumeIsolated {
      #if DEBUG
      Launcher.shared.hide()
      #endif
    }
  }
}
