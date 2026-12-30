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
  /// Whether the toolbar follows the sidebar divider, giving each column its own titlebar section.
  var tracksSidebar = true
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
      if tracksSidebar {
        items.append(.sidebarTrackingSeparator)
      }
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

  private final class WindowChrome {
    /// The window's own title.
    private(set) var title: String
    let style: NSWindow.ToolbarStyle
    /// The title the window had after a navigator last set it.
    private var shownTitle: String

    init(of window: NSWindow) {
      title = window.title
      style = window.toolbarStyle
      shownTitle = window.title
    }

    /// Shows a navigator's title, or the window's own one for `nil`.
    func show(_ navigatorTitle: String?, in window: NSWindow) {
      // The app set the title since, so that is the window's own title now.
      if window.title != shownTitle {
        title = window.title
      }
      window.title = navigatorTitle ?? title
      shownTitle = window.title
    }
  }

  private final class WeakToolbar {
    weak var value: NavigatorWindowToolbar?
    init(_ value: NavigatorWindowToolbar) { self.value = value }
  }

  private static var all: [WeakToolbar] = []
  /// The title and toolbar style each window had before a navigator installed a toolbar in it.
  /// Keyed weakly, so a window that goes away takes its entry with it.
  private static let savedChrome = NSMapTable<NSWindow, WindowChrome>.weakToStrongObjects()

  let delegate: NavigatorToolbarDelegate
  /// The navigator's root view, which decides its window and how deep it is.
  weak var hostView: NSView?
  /// Reports what the navigator needs. Updated with `update()` whenever that may have changed.
  var demand: () -> Demand = { .none }
  /// Applies the navigator's items and title after its toolbar is shown, and whenever it changes.
  var applyChrome: (() -> Void)?
  private let toolbar: NSToolbar
  private weak var lastWindow: NSWindow?

  /// A toolbar the app installed keeps navigators out of its window; once it leaves, the window's navigators run one
  /// election for it, also while the window is minimized or hidden. A window being torn down keeps no toolbar.
  private static let appToolbarObserver = NotificationCenter.default.addObserver(
    forName: .nitroAppToolbarDidLeaveWindow,
    object: nil,
    queue: nil
  ) { note in
    guard let window = note.object as? NSWindow else { return }
    let electAgain = {
      if !NitroWindowTeardown.isTearingDown(window) {
        elect(in: window)
      }
    }
    // Windows are only touched on the main thread, whichever thread posted.
    if Thread.isMainThread {
      electAgain()
    } else {
      DispatchQueue.main.async(execute: electAgain)
    }
  }

  init(identifier: NSToolbar.Identifier, delegate: NavigatorToolbarDelegate) {
    self.delegate = delegate
    // AppKit keeps toolbars that share an identifier in sync, so each navigator gets its own.
    toolbar = NSToolbar(identifier: "\(identifier).\(UUID().uuidString)")
    toolbar.delegate = delegate
    toolbar.displayMode = .iconOnly
    toolbar.allowsUserCustomization = false
    Self.all.removeAll { $0.value == nil }
    Self.all.append(WeakToolbar(self))
    _ = Self.appToolbarObserver
  }

  deinit {
    // The window may still show this toolbar; let the next navigator, or the window's own chrome, take over.
    // A navigator can be released off the main thread, so the window is only touched on main.
    guard let window = lastWindow else { return }
    let toolbar = self.toolbar
    DispatchQueue.main.async { [weak window] in
      guard let window, window.toolbar === toolbar else { return }
      Self.elect(in: window, releasing: toolbar)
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
      for identifier in desired {
        toolbar.insertItem(withItemIdentifier: identifier, at: toolbar.items.count)
      }
    }
    toolbar.validateVisibleItems()
  }

  /// Sets the window title while this toolbar is shown. `nil` shows the window's own title.
  func setTitle(_ title: String?) {
    guard let window = installedWindow else { return }
    if let chrome = Self.savedChrome.object(forKey: window) {
      chrome.show(title, in: window)
    } else if let title {
      window.title = title
    }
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

  /// Picks the navigator whose toolbar `window` shows. `releasing` is the toolbar of a navigator that went away
  /// while its toolbar was still installed.
  private static func elect(in window: NSWindow, releasing: NSToolbar? = nil) {
    // A sheet has its own title bar; a navigator inside it doesn't get a toolbar.
    guard window.sheetParent == nil else { return }
    all.removeAll { $0.value == nil }
    let toolbars = all.compactMap(\.value)
    let showsNavigatorToolbar = window.toolbar.map { installed in
      installed === releasing || toolbars.contains { $0.toolbar === installed }
    } ?? false
    // Never replace a toolbar the app installed itself.
    if window.toolbar != nil, !showsNavigatorToolbar { return }

    let elected = toolbars
      .filter { $0.isCandidate(in: window) }
      .max { ($0.demand(), $0.depth) < ($1.demand(), $1.depth) }
    if let elected {
      if window.toolbar !== elected.toolbar {
        // Keep the chrome from before the first navigator toolbar: when a toolbar the app installed has just left,
        // the window shows the chrome the navigator gave it, not its own.
        if !showsNavigatorToolbar, savedChrome.object(forKey: window) == nil {
          savedChrome.setObject(WindowChrome(of: window), forKey: window)
        }
        elected.lastWindow = window
        // Set the items' state first, so AppKit builds the right items once when the toolbar goes in.
        elected.applyChrome?()
        window.toolbar = elected.toolbar
        window.toolbarStyle = .unified
      }
      elected.applyChrome?()
    } else {
      if showsNavigatorToolbar {
        window.toolbar = nil
      }
      // No navigator wants the window, so it gets back the chrome from before the first navigator toolbar. That
      // includes a navigator that left while a toolbar the app installed was shown, which kept it from restoring.
      if let saved = savedChrome.object(forKey: window) {
        savedChrome.removeObject(forKey: window)
        window.toolbarStyle = saved.style
        saved.show(nil, in: window)
      }
    }
  }
}
