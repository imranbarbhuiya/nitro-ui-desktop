internal import AppKit
internal import Foundation
internal import NitroUIRenderer

/// User-facing navigator strings. Apps translate them in their own `Localizable.strings`.
enum NavigatorStrings {
  static var back: String { NSLocalizedString("Back", bundle: .main, comment: "Toolbar button that goes back one screen") }
  static var goBack: String { NSLocalizedString("Go Back", bundle: .main, comment: "Tooltip of the toolbar back button") }
  static var sidebar: String { NSLocalizedString("Sidebar", bundle: .main, comment: "Toolbar button that shows or hides the sidebar") }
  static var toggleSidebar: String {
    NSLocalizedString("Toggle Sidebar", bundle: .main, comment: "Tooltip of the toolbar sidebar button")
  }
  static var close: String { NSLocalizedString("Close", bundle: .main, comment: "Button that closes a sheet") }
}

/// The root view of a navigator, which reports when it enters or leaves a window.
class NavigatorHostView: FlippedView {
  var onWindowChanged: (() -> Void)?

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    onWindowChanged?()
  }
}

/// Builds the Back and sidebar toggle items a navigator shows in the window toolbar.
final class NavigatorToolbarDelegate: NSObject, NSToolbarDelegate, NSToolbarItemValidation {
  private let backItemIdentifier: NSToolbarItem.Identifier
  private let hasSidebar: Bool

  var showsSidebarToggle = false
  var isSidebarToggleEnabled = true
  var showsBackButton = false
  var headerTint: NSColor? {
    didSet { backButton?.contentTintColor = headerTint }
  }
  var onBack: (() -> Void)?
  var onToggleSidebar: (() -> Void)?
  private weak var backButton: NSButton?

  init(backItemIdentifier: NSToolbarItem.Identifier, hasSidebar: Bool) {
    self.backItemIdentifier = backItemIdentifier
    self.hasSidebar = hasSidebar
    super.init()
  }

  var itemIdentifiers: [NSToolbarItem.Identifier] {
    var items: [NSToolbarItem.Identifier] = []
    if hasSidebar {
      if showsSidebarToggle {
        items.append(.toggleSidebar)
      }
      items.append(.sidebarTrackingSeparator)
    }
    if showsBackButton {
      items.append(backItemIdentifier)
    }
    items.append(.flexibleSpace)
    return items
  }

  func toolbarAllowedItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
    [.toggleSidebar, .sidebarTrackingSeparator, backItemIdentifier, .flexibleSpace]
  }

  func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
    itemIdentifiers
  }

  func toolbar(
    _ toolbar: NSToolbar,
    itemForItemIdentifier itemIdentifier: NSToolbarItem.Identifier,
    willBeInsertedIntoToolbar flag: Bool
  ) -> NSToolbarItem? {
    switch itemIdentifier {
    case .toggleSidebar:
      let item = NSToolbarItem(itemIdentifier: .toggleSidebar)
      item.label = NavigatorStrings.sidebar
      item.paletteLabel = NavigatorStrings.toggleSidebar
      item.toolTip = NavigatorStrings.toggleSidebar
      item.image = NSImage(systemSymbolName: "sidebar.leading", accessibilityDescription: NavigatorStrings.toggleSidebar)
      item.isNavigational = true
      item.target = self
      item.action = #selector(handleToggleSidebar(_:))
      return item
    case backItemIdentifier:
      let item = NSToolbarItem(itemIdentifier: backItemIdentifier)
      item.label = NavigatorStrings.back
      item.paletteLabel = NavigatorStrings.back
      item.toolTip = NavigatorStrings.goBack
      item.isNavigational = true
      let button = NSButton(
        image: NSImage(systemSymbolName: "chevron.backward", accessibilityDescription: NavigatorStrings.back) ?? NSImage(),
        target: self,
        action: #selector(handleBack(_:))
      )
      button.bezelStyle = .texturedRounded
      button.contentTintColor = headerTint
      backButton = button
      item.view = button
      return item
    default:
      return nil
    }
  }

  func validateToolbarItem(_ item: NSToolbarItem) -> Bool {
    item.itemIdentifier == .toggleSidebar ? isSidebarToggleEnabled : true
  }

  @objc private func handleToggleSidebar(_ sender: Any?) {
    onToggleSidebar?()
  }

  @objc private func handleBack(_ sender: Any?) {
    onBack?()
  }
}

/// A toolbar a navigator installs in its window while it is on screen. Only one navigator owns a window's
/// toolbar at a time; releasing it restores the window's title and toolbar style and lets the next navigator in.
final class NavigatorWindowToolbar {
  private static let releasedNotification = Notification.Name("NitroNavigatorWindowToolbarReleased")

  let delegate: NavigatorToolbarDelegate
  /// Called when another navigator gives up the toolbar of a window, so this one can take it over.
  var onOtherReleased: ((NSWindow) -> Void)?
  private let identifier: NSToolbar.Identifier
  private var toolbar: NSToolbar?
  private weak var window: NSWindow?
  private var savedTitle = ""
  private var savedStyle: NSWindow.ToolbarStyle = .automatic
  private var isReleasing = false
  private var releaseObserver: NSObjectProtocol?

  init(identifier: NSToolbar.Identifier, delegate: NavigatorToolbarDelegate) {
    self.identifier = identifier
    self.delegate = delegate
    releaseObserver = NotificationCenter.default.addObserver(
      forName: Self.releasedNotification,
      object: nil,
      queue: nil
    ) { [weak self] notification in
      guard let self, !self.isReleasing, let window = notification.object as? NSWindow else { return }
      self.onOtherReleased?(window)
    }
  }

  deinit {
    if let releaseObserver {
      NotificationCenter.default.removeObserver(releaseObserver)
    }
  }

  /// The window this toolbar is installed in, while it is still that window's toolbar.
  var installedWindow: NSWindow? {
    guard let window, let toolbar, window.toolbar === toolbar else { return nil }
    return window
  }

  /// Installs the toolbar in `window` if the window has no toolbar, and returns whether this navigator owns it.
  @discardableResult
  func claim(_ window: NSWindow) -> Bool {
    if installedWindow === window { return true }
    release()
    guard window.toolbar == nil else { return false }
    let toolbar = NSToolbar(identifier: identifier)
    toolbar.delegate = delegate
    toolbar.displayMode = .iconOnly
    toolbar.allowsUserCustomization = false
    savedTitle = window.title
    savedStyle = window.toolbarStyle
    window.toolbar = toolbar
    window.toolbarStyle = .unified
    self.toolbar = toolbar
    self.window = window
    return true
  }

  func release() {
    let window = installedWindow
    toolbar = nil
    self.window = nil
    guard let window else { return }
    window.toolbar = nil
    window.toolbarStyle = savedStyle
    window.title = savedTitle
    isReleasing = true
    NotificationCenter.default.post(name: Self.releasedNotification, object: window)
    isReleasing = false
  }

  /// Rebuilds the toolbar items when the delegate's items changed.
  func reloadItems() {
    guard let toolbar = installedWindow?.toolbar else { return }
    let desired = delegate.itemIdentifiers
    guard toolbar.items.map(\.itemIdentifier) != desired else { return }
    while !toolbar.items.isEmpty {
      toolbar.removeItem(at: 0)
    }
    for (index, identifier) in desired.enumerated() {
      toolbar.insertItem(withItemIdentifier: identifier, at: index)
    }
  }

  /// Sets the window title while this navigator owns the toolbar.
  func setTitle(_ title: String) {
    installedWindow?.title = title
  }
}
