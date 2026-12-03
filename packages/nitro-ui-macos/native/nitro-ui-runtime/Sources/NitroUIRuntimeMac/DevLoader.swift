public import AppKit

/// Loads the app's JavaScript from a dev server instead of its bundle. nitro-ui-dev sets one in Debug builds.
@MainActor
public protocol DevLoader: AnyObject {
  /// Starts or resumes a dev session, invoking `registerAppModules` before running JS
  /// and `onAppLoaded` after `app.js` has run and registered the root component.
  func showLauncher(
    registerAppModules: @escaping () -> Void,
    onAppLoaded: @escaping (JSRuntime) -> Void
  )
  func handleMemoryPressure()
  func bind(to window: NSWindow)
  func unbind(from window: NSWindow)
  func beforeReload()
}
