#if DEBUG
import AppKit
import Foundation

/// Lets an app load its Debug bundle without running an embedded JavaScript client.
@MainActor
public enum DevLauncher {
  public static func bind(to window: NSWindow) {
    DevTools.appWindow = window
    ErrorSheet.shared.present()
  }

  public static func unbind(from window: NSWindow) {
    if DevTools.appWindow === window {
      DevMenu.shared.hide()
      Toast.shared.hide()
      ReloadAnimation.shared.hide()
      DevTools.appWindow = nil
    }
  }

  public static func show(onOpen: @escaping (String, Bool) -> Void) {
    Launcher.shared.show(onOpen: onOpen, onClose: nil)
  }

  public static func hide() {
    Launcher.shared.hide()
  }

  public static func showLoading() {
    ReloadAnimation.shared.show(mode: .reload)
  }

  public static func hideLoading() {
    ReloadAnimation.shared.hide()
  }

  public static func showBuildError(_ message: String, title: String) {
    ErrorSheet.shared.showBuildError(message, title: title)
  }

  public static func prepareSession(serverURL: String, fromCache: Bool) {
    DevSession.shared.session = (serverURL: serverURL, fromCache: fromCache, appLoaded: false)
  }

  public static func markAppLoaded() {
    Launcher.shared.markAppLoaded()
  }
}

/// Manages server selection, launch arguments, and the AppKit connection/retry window.
@MainActor
final class Launcher: NSObject {
  static let shared = Launcher()
  private static let defaultServerURL = "http://localhost:8081"
  private static let lastServerURLKey = "NitroUIDev.lastServerURL"
  private static let launchArguments = UserDefaults.standard.volatileDomain(forName: UserDefaults.argumentDomain)

  /// A server passed at launch via `-NitroUIDevServerURL <url>` or `NITRO_DEV_SERVER_URL`.
  static let launchServerURL: String? = {
    if let arg = launchArguments["NitroUIDevServerURL"] as? String, arg.isEmpty == false {
      return arg
    }
    if let env = ProcessInfo.processInfo.environment["NITRO_DEV_SERVER_URL"], env.isEmpty == false {
      return env
    }
    return nil
  }()

  /// Marked by `-NitroUITestRun YES` so automated runs do not pollute saved bundle caches.
  static let testServerURL: String? =
    launchArguments["NitroUITestRun"] as? String == "YES" ? launchServerURL : nil

  private var windowController: LauncherWindowController?
  private var onOpen: ((String, Bool) -> Void)?
  private var onClose: (() -> Void)?
  private var shouldAutoConnect = true
  private var attemptedURL: String?
  private var errorMessage: String?

  var isVisible: Bool { windowController?.window?.isVisible == true }

  private override init() {
    super.init()
  }

  func show(onOpen: @escaping (String, Bool) -> Void, onClose: (() -> Void)?) {
    let autoConnect = shouldAutoConnect
    shouldAutoConnect = false
    errorMessage = nil

    if let pendingServer = DevSession.shared.pendingServer {
      DevSession.shared.pendingServer = nil
      attemptedURL = pendingServer.url
      onOpen(pendingServer.url, pendingServer.useSavedBundle)
      return
    }
    if autoConnect, let url = Self.launchServerURL {
      if Self.testServerURL == nil { remember(url) }
      attemptedURL = url
      onOpen(url, false)
      return
    }
    if autoConnect {
      let url = UserDefaults.standard.string(forKey: Self.lastServerURLKey) ?? Self.defaultServerURL
      attemptedURL = url
      onOpen(url, false)
      return
    }

    self.onOpen = onOpen
    self.onClose = onClose
    present()
  }

  func showWithError(
    _ message: String,
    attemptedURL: String,
    onOpen: @escaping (String, Bool) -> Void,
    onClose: (() -> Void)? = nil
  ) {
    self.errorMessage = message
    self.attemptedURL = attemptedURL
    self.onOpen = onOpen
    self.onClose = onClose
    present()
  }

  func hide() {
    onOpen = nil
    onClose = nil
    // Clear the property first: a user close reaches `close()`, which calls `hide()` again.
    let controller = windowController
    windowController = nil
    controller?.dismiss()
    ErrorSheet.shared.updateNotification()
  }

  func markAppLoaded() {
    DevSession.shared.session?.appLoaded = true
    attemptedURL = nil
    errorMessage = nil
  }

  private func close() {
    let closeHandler = onClose
    attemptedURL = nil
    errorMessage = nil
    hide()
    closeHandler?()
  }

  private func select(_ url: String, useSavedBundle: Bool) {
    let trimmed = url.trimmingCharacters(in: .whitespacesAndNewlines)
    guard trimmed.isEmpty == false else { return }
    guard let serverURL = Self.serverURL(from: trimmed) else {
      attemptedURL = trimmed
      errorMessage = "\(trimmed) is not a server address. Enter one like http://localhost:8081."
      present()
      return
    }
    attemptedURL = serverURL
    if Self.testServerURL == nil { remember(serverURL) }
    onOpen?(serverURL, useSavedBundle)
  }

  /// An http(s) server URL for what was typed, adding `http://` when the scheme was left out.
  static func serverURL(from input: String) -> String? {
    let candidate = input.contains("://") ? input : "http://\(input)"
    guard var components = URLComponents(string: candidate), let scheme = components.scheme?.lowercased(),
          scheme == "http" || scheme == "https", components.host?.isEmpty == false else {
      return nil
    }
    // The bundle loader and the dev server cache compare the scheme as written, so store it in lower case.
    components.scheme = scheme
    return components.string
  }

  private func remember(_ url: String) {
    UserDefaults.standard.set(url, forKey: Self.lastServerURLKey)
  }

  private func present() {
    guard onOpen != nil else { return }
    Toast.shared.hide()
    let initialURL = attemptedURL
      ?? DevSession.shared.session?.serverURL
      ?? UserDefaults.standard.string(forKey: Self.lastServerURLKey)
      ?? Self.defaultServerURL

    let previous = windowController
    let controller = LauncherWindowController(
      initialURL: initialURL,
      errorMessage: errorMessage,
      savedBundles: SavedBundles.list(),
      onConnect: { [weak self] url, useSavedBundle in
        self?.select(url, useSavedBundle: useSavedBundle)
      },
      onClose: onClose == nil ? nil : { [weak self] in
        self?.close()
      }
    )
    windowController = controller
    controller.showWindow(nil)
    controller.window?.center()
    controller.window?.makeKeyAndOrderFront(nil)
    // Close the old window only after the new one is up, so the app never runs out of windows here.
    previous?.dismiss()
    ErrorSheet.shared.updateNotification()
  }
}
#endif
