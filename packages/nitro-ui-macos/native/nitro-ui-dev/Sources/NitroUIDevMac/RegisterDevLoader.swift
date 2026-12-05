import AppKit
import NitroUIRuntime

#if DEBUG
extension DevSession: DevLoader {
  public func bind(to window: NSWindow) {
    DevLauncher.bind(to: window)
  }

  public func unbind(from window: NSWindow) {
    DevLauncher.unbind(from: window)
  }
}
#endif

/// Makes NitroUIAppDelegate load JavaScript from a dev server unless `-NitroUINoDevServer YES` is passed.
/// Does nothing in Release builds.
@MainActor
public func registerDevLoader() {
  #if DEBUG
  let launchArguments = UserDefaults.standard.volatileDomain(forName: UserDefaults.argumentDomain)
  if launchArguments["NitroUINoDevServer"] as? String == "YES" {
    return
  }
  NitroUIAppDelegate.devLoader = DevSession.shared
  #endif
}
