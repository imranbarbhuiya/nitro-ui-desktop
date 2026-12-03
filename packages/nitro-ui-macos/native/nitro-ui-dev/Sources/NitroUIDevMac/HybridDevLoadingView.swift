import NitroModules

final class HybridDevLoadingView: HybridDevLoadingViewSpec {
  static func showReload() throws {
    MainActor.assumeIsolated {
      #if DEBUG
      ReloadAnimation.shared.show(mode: .reload)
      #endif
    }
  }

  static func showRefresh() throws {
    MainActor.assumeIsolated {
      #if DEBUG
      ReloadAnimation.shared.show(mode: .refresh)
      #endif
    }
  }

  static func hide() throws {
    MainActor.assumeIsolated {
      #if DEBUG
      ReloadAnimation.shared.hide()
      #endif
    }
  }
}
