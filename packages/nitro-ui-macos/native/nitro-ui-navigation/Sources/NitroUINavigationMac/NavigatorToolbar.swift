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

/// A navigator's toolbar. Each window shows the toolbar of one navigator: the deepest visible one that has
/// buttons to show, else the deepest visible one that shows a title. A toolbar the app installed itself is
/// never replaced. When no navigator needs the toolbar, the window gets back its own title and toolbar style.
final class NavigatorWindowToolbar {
  /// What a navigator needs from the window toolbar right now.
  enum Demand: Int, Comparable {
    case none, title, buttons

    static func < (lhs: Demand, rhs: Demand) -> Bool { lhs.rawValue < rhs.rawValue }
  }

  private struct WindowChrome {
    let title: String
    let style: NSWindow.ToolbarStyle
  }

  private final class WeakToolbar {
    weak var value: NavigatorWindowToolbar?
    init(_ value: NavigatorWindowToolbar) { self.value = value }
  }

  private static var all: [WeakToolbar] = []
  /// The title and toolbar style each window had before a navigator installed a toolbar in it.
  private static var savedChrome: [ObjectIdentifier: WindowChrome] = [:]

  let delegate: NavigatorToolbarDelegate
  /// The navigator's root view, which decides its window and how deep it is.
  weak var hostView: NSView?
  /// Reports what the navigator needs. Updated with `update()` whenever that may have changed.
  var demand: () -> Demand = { .none }
  /// Applies the navigator's items and title after its toolbar is shown, and whenever it changes.
  var applyChrome: (() -> Void)?
  private let toolbar: NSToolbar
  private weak var lastWindow: NSWindow?

  init(identifier: NSToolbar.Identifier, delegate: NavigatorToolbarDelegate) {
    self.delegate = delegate
    // AppKit keeps toolbars that share an identifier in sync, so each navigator gets its own.
    toolbar = NSToolbar(identifier: "\(identifier).\(UUID().uuidString)")
    toolbar.delegate = delegate
    toolbar.displayMode = .iconOnly
    toolbar.allowsUserCustomization = false
    Self.all.removeAll { $0.value == nil }
    Self.all.append(WeakToolbar(self))
  }

  deinit {
    // The window still holds the toolbar; let the next navigator, or the window's own chrome, take over.
    if let window = lastWindow, window.toolbar === toolbar {
      window.toolbar = nil
      DispatchQueue.main.async {
        Self.elect(in: window)
      }
    }
  }

  /// The window this toolbar is shown in.
  var installedWindow: NSWindow? {
    guard let window = lastWindow, window.toolbar === toolbar else { return nil }
    return window
  }

  /// Re-runs the election for the windows this navigator is leaving and joining.
  func update() {
    let window = hostView?.window
    let previous = lastWindow
    lastWindow = window
    if let previous, previous !== window {
      Self.elect(in: previous)
    }
    if let window {
      Self.elect(in: window)
    }
  }

  /// Rebuilds the toolbar items when the delegate's items changed.
  func reloadItems() {
    guard installedWindow != nil else { return }
    let desired = delegate.itemIdentifiers
    if toolbar.items.map(\.itemIdentifier) != desired {
      while !toolbar.items.isEmpty {
        toolbar.removeItem(at: 0)
      }
      for (index, identifier) in desired.enumerated() {
        toolbar.insertItem(withItemIdentifier: identifier, at: index)
      }
    }
    toolbar.validateVisibleItems()
  }

  /// Sets the window title while this toolbar is shown. `nil` shows the window's own title.
  func setTitle(_ title: String?) {
    guard let window = installedWindow else { return }
    window.title = title ?? Self.savedChrome[ObjectIdentifier(window)]?.title ?? window.title
  }

  private var depth: Int {
    var count = 0
    var view = hostView?.superview
    while let current = view {
      count += 1
      view = current.superview
    }
    return count
  }

  private func isCandidate(in window: NSWindow) -> Bool {
    guard let hostView, hostView.window === window, !hostView.isHiddenOrHasHiddenAncestor else { return false }
    return demand() != .none
  }

  private static func elect(in window: NSWindow) {
    all.removeAll { $0.value == nil }
    let toolbars = all.compactMap(\.value)
    let current = toolbars.first { window.toolbar === $0.toolbar }
    // Never replace a toolbar the app installed itself.
    if window.toolbar != nil, current == nil { return }

    let elected = toolbars
      .filter { $0.isCandidate(in: window) }
      .max { ($0.demand(), $0.depth) < ($1.demand(), $1.depth) }
    let key = ObjectIdentifier(window)
    if let elected {
      if current !== elected {
        if current == nil {
          savedChrome[key] = WindowChrome(title: window.title, style: window.toolbarStyle)
        }
        elected.lastWindow = window
        window.toolbar = elected.toolbar
        window.toolbarStyle = .unified
      }
      elected.applyChrome?()
    } else if current != nil {
      window.toolbar = nil
      if let saved = savedChrome.removeValue(forKey: key) {
        window.toolbarStyle = saved.style
        window.title = saved.title
      }
    }
  }
}
