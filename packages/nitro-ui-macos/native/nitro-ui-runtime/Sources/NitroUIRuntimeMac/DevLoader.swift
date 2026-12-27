public import AppKit

/// Loads the app's JavaScript from a dev server instead of its bundle. nitro-ui-dev sets one in Debug builds.
@MainActor
public protocol DevLoader: AnyObject {
  /// Starts or resumes a dev session in a runtime with `modules`, invoking `onAppLoaded` after `app.js` has run and registered the root component.
  func showLauncher(
    modules: [RuntimeModule],
    onAppLoaded: @escaping (JSRuntime) -> Void
  )
  func handleMemoryPressure()
  func bind(to window: NSWindow)
  func unbind(from window: NSWindow)
  func beforeReload()
}
