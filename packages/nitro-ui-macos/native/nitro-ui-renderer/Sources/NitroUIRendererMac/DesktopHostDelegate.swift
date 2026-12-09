public import AppKit
public import Foundation

/// Protocol adopted by the macOS app delegate so desktop modules can participate in
/// AppKit application lifecycle hooks (quit interception, last-window policy, Dock menu,
/// open-file/deep-link URLs, and runtime reload cleanup) without coupling to `NitroUIRuntime`.
extension Notification.Name {
  /// Posted with the window as its object after a toolbar the app installed, such as `nitro-ui-desktop`'s
  /// `WindowToolbar`, leaves the window, so the window's navigators can show their own toolbar again.
  public static let nitroAppToolbarDidLeaveWindow = Notification.Name("NitroUIAppToolbarDidLeaveWindow")
}

public protocol NitroDesktopHostDelegate: AnyObject {
  var windowTitle: String { get }
  var shouldTerminateAfterLastWindowClosedHandler: (() -> Bool)? { get set }
  var shouldTerminateHandler: (() -> Bool)? { get set }
  var dockMenuProvider: (() -> NSMenu?)? { get set }
  var openURLsHandler: (([URL]) -> Void)? { get set }
  var beforeReloadHandler: (() -> Void)? { get set }
}
