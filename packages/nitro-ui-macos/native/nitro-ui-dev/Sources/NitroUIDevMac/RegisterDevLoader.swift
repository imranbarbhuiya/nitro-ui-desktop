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

/// Makes NitroUIAppDelegate load JavaScript from a dev server. Does nothing in Release builds.
@MainActor
public func registerDevLoader() {
  #if DEBUG
  NitroUIAppDelegate.devLoader = DevSession.shared
  #endif
}
