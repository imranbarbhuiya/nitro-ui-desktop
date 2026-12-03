import NitroModules

final class HybridDevToast: HybridDevToastSpec {
  static func show(message: String, symbol: String, onPress: (any Callback<(), Void>)?) throws {
    MainActor.assumeIsolated {
      #if DEBUG
      Toast.shared.show(message, symbol: symbol, onPress: onPress.map { callback in { callback.callAndForget(()) } })
      #endif
    }
  }

  static func hide() throws {
    MainActor.assumeIsolated {
      #if DEBUG
      Toast.shared.hide()
      #endif
    }
  }
}
