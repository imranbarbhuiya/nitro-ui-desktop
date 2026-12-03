import NitroModules

final class HybridDevMenu: HybridDevMenuSpec {
  static func setOnSwitchServer(onSwitchServer: (any Callback<(), Void>)?) throws {
    MainActor.assumeIsolated {
      #if DEBUG
      DevMenu.shared.onSwitchServer = onSwitchServer.map { callback in { callback.callAndForget(()) } }
      if onSwitchServer != nil {
        DevShortcuts.shared.install()
      } else {
        DevMenu.shared.hide()
      }
      #endif
    }
  }

  static func setConnected(isConnected: Bool) throws {
    MainActor.assumeIsolated {
      #if DEBUG
      DevMenu.shared.isConnected = isConnected
      #endif
    }
  }

  static func toggle() throws {
    MainActor.assumeIsolated {
      #if DEBUG
      DevMenu.shared.toggle()
      #endif
    }
  }

  static func hide() throws {
    MainActor.assumeIsolated {
      #if DEBUG
      DevMenu.shared.hide()
      #endif
    }
  }
}
