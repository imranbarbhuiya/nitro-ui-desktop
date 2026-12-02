/**
 * Conform `AppDelegate` to `RuntimeReloadableAppDelegate` so
 * `Application.reloadRuntime()` can reload the JS Runtime.
 */
public protocol RuntimeReloadableAppDelegate {
  func reloadRuntime()
}
