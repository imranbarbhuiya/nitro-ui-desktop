internal import AppKit
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer

private final class TrayButtonTarget: NSObject {
  weak var owner: HybridDesktopTray?

  @objc func handleButtonClick(_ sender: Any?) {
    owner?.handleButtonAction()
  }
}

private final class TrayMenuDelegate: NSObject, NSMenuDelegate {
  weak var owner: HybridDesktopTray?

  func menuWillOpen(_ menu: NSMenu) {
    owner?.handleMenuWillOpen(menu)
  }

  func menuDidClose(_ menu: NSMenu) {
    owner?.handleMenuDidClose(menu)
  }
}

final class HybridDesktopTray: HybridNativeDesktopTraySpec {
  /// Trays stay in the menu bar until `remove()` or a runtime reload, even when JS drops its
  /// reference, so this registry holds them strongly.
  nonisolated(unsafe) private static var activeTrays: [ObjectIdentifier: HybridDesktopTray] = [:]
  nonisolated(unsafe) static var activeTrayMenuForTesting: NSMenu?
  nonisolated(unsafe) private static var testingButtonOverride: TrayClickButton?

  /// The last click a test simulated. Nil in an app that never simulates one, so a real click reads nothing here.
  private struct SimulatedClick {
    let tray: ObjectIdentifier
    /// From the start of the click until `performClick` has returned.
    var isClicking: Bool
    /// System uptime until which one more open of the tray's menu belongs to this click.
    var secondOpenDeadline: TimeInterval?
  }

  /// The opens of a tray menu since a test last read them. See `takeMenuOpenCountsForTesting()`.
  struct MenuOpenCountsForTesting {
    var duringClicks = 0
    var secondOpensClosed = 0
    var unexplained = 0
  }

  nonisolated(unsafe) private static var simulatedClick: SimulatedClick?
  nonisolated(unsafe) private static var menuOpenCountsForTesting = MenuOpenCountsForTesting()
  /// How long after a simulated click the second open of the menu can still arrive. It came 18 to 46 ms after
  /// `performClick` returned in the runs that were traced, some on a machine under load. This is five times the
  /// longest.
  private static let secondOpenWindow: TimeInterval = 0.25

  private static func findActiveTray(title: String) -> HybridDesktopTray? {
    return activeTrays.values.first { $0.title == title }
  }

  public static func simulateLeftClickForTesting(title: String) -> Bool {
    return simulateClickForTesting(title: title, button: .left)
  }

  public static func simulateRightClickForTesting(title: String) -> Bool {
    return simulateClickForTesting(title: title, button: .right)
  }

  private static func simulateClickForTesting(title: String, button clickButton: TrayClickButton) -> Bool {
    guard let tray = findActiveTray(title: title), let button = tray.statusItem?.button else {
      return false
    }
    testingButtonOverride = clickButton
    defer { testingButtonOverride = nil }
    performSimulatedClick(on: tray) { button.performClick(nil) }
    return true
  }

  /// Runs a programmatic click on the tray's button for a test.
  ///
  /// `performClick` opens the tray's menu itself and returns once the menu has closed. AppKit also asks the status
  /// item to open its menu from a block on the main run loop, the way a real click reaches it. That request does
  /// nothing while the menu is open. A test closes the menu within 50 ms, and the request often came after that and
  /// opened the menu a second time. Nothing closed that menu, the test counted a second click, and the open menu
  /// swallowed the next simulated click.
  ///
  /// That second open is part of the simulated click. For a short time after the click, one open of the same
  /// tray's menu is closed again and not reported. Nothing waits for it: when it does not come, the next open after
  /// the deadline is handled like any other.
  private static func performSimulatedClick(on tray: HybridDesktopTray, _ click: () -> Void) {
    let id = ObjectIdentifier(tray)
    let opensMenu = tray.statusItem?.menu != nil
    simulatedClick = SimulatedClick(tray: id, isClicking: true, secondOpenDeadline: nil)
    click()
    let deadline = opensMenu ? ProcessInfo.processInfo.systemUptime + secondOpenWindow : nil
    simulatedClick = SimulatedClick(tray: id, isClicking: false, secondOpenDeadline: deadline)
  }

  /// Whether this open of the tray's menu is the second one of a simulated click, which the caller closes and does
  /// not report. Every open is counted for a test to check: the one a simulated click makes while it runs, the second
  /// one, and any other.
  private static func isSecondOpenOfSimulatedClick(for tray: HybridDesktopTray) -> Bool {
    guard var click = simulatedClick, click.tray == ObjectIdentifier(tray) else {
      menuOpenCountsForTesting.unexplained += 1
      return false
    }
    if click.isClicking {
      menuOpenCountsForTesting.duringClicks += 1
      return false
    }
    // The second open has no mouse event behind it. An open on a real click of the button is never closed here, even
    // right after a simulated one.
    if let deadline = click.secondOpenDeadline, ProcessInfo.processInfo.systemUptime <= deadline,
       !isMouseEvent(NSApp.currentEvent, on: tray) {
      // One per click.
      click.secondOpenDeadline = nil
      simulatedClick = click
      menuOpenCountsForTesting.secondOpensClosed += 1
      return true
    }
    menuOpenCountsForTesting.unexplained += 1
    return false
  }

  private static func isMouseEvent(_ event: NSEvent?, on tray: HybridDesktopTray) -> Bool {
    guard let event, let buttonWindow = tray.statusItem?.button?.window, event.window === buttonWindow else {
      return false
    }
    switch event.type {
    case .leftMouseDown, .leftMouseUp, .rightMouseDown, .rightMouseUp, .otherMouseDown, .otherMouseUp:
      return true
    default:
      return false
    }
  }

  /// The opens of a tray menu since the last call: the ones simulated clicks made while they ran, the second opens
  /// that came after a simulated click and were closed, and the ones that no simulated click explains. A click
  /// simulated before this call no longer explains an open after it.
  static func takeMenuOpenCountsForTesting() -> MenuOpenCountsForTesting {
    let counts = menuOpenCountsForTesting
    menuOpenCountsForTesting = MenuOpenCountsForTesting()
    simulatedClick = nil
    return counts
  }

  /// Presses the tray's button the way assistive technology does (AXPress), with no test hook involved: the menu
  /// opens the way it opens in a shipped app, and nothing closes a second open.
  public static func pressForAccessibilityForTesting(title: String) -> Bool {
    guard let button = findActiveTray(title: title)?.statusItem?.button else { return false }
    // AppKit opens the menu and returns false for a status item that has one.
    _ = button.accessibilityPerformPress()
    return true
  }

  public static func hasAttachedMenuForTesting(title: String) -> Bool {
    guard let tray = findActiveTray(title: title) else { return false }
    return tray.statusItem?.menu != nil
  }

  public static func invokeButtonActionForTesting(title: String) -> Bool {
    guard let tray = findActiveTray(title: title),
          let button = tray.statusItem?.button,
          let action = button.action,
          let target = button.target else {
      return false
    }
    testingButtonOverride = .left
    defer { testingButtonOverride = nil }
    // The action clicks the button itself when the tray has a menu.
    var sent = false
    performSimulatedClick(on: tray) { sent = NSApp.sendAction(action, to: target, from: button) }
    return sent
  }

  public static var activeTrayCountForTesting: Int {
    return activeTrays.count
  }

  private var statusItem: NSStatusItem?
  private let buttonTarget = TrayButtonTarget()
  private let menuDelegate = TrayMenuDelegate()
  private var menu: NSMenu?
  private var menuTarget: AnyObject?
  private var clickListener: (any Callback<TrayClickButton, Void>)?
  private var reloadCleanupID: UUID?
  private var isOpeningMenu = false
  private(set) var isRemoved = false

  init(options: TrayOptions) throws {
    try super.init()
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    self.statusItem = item
    buttonTarget.owner = self
    menuDelegate.owner = self

    if let button = item.button {
      button.title = options.title ?? ""
      button.toolTip = options.tooltip
      button.target = buttonTarget
      button.action = #selector(TrayButtonTarget.handleButtonClick(_:))
      button.sendAction(on: [.leftMouseUp, .rightMouseUp])
    }

    let isTemplate = options.isTemplate ?? true
    do {
      if let iconPath = options.iconPath, !iconPath.isEmpty {
        try setIconFromFile(path: iconPath, isTemplate: isTemplate)
      } else if let symbolName = options.symbolName, !symbolName.isEmpty {
        try setIconFromSymbol(symbolName: symbolName, isTemplate: isTemplate)
      }
    } catch {
      removeInternal()
      throw error
    }

    reloadCleanupID = DesktopLifecycleCoordinator.shared.registerCleanup { [weak self] in
      self?.removeInternal()
    }
    Self.activeTrays[ObjectIdentifier(self)] = self
  }

  var title: String {
    get { statusItem?.button?.title ?? "" }
    set { statusItem?.button?.title = newValue }
  }

  var tooltip: String {
    get { statusItem?.button?.toolTip ?? "" }
    set { statusItem?.button?.toolTip = newValue }
  }

  func setIconFromFile(path: String, isTemplate: Bool) throws {
    guard let image = NSImage(contentsOfFile: path) else {
      throw RuntimeError("Failed to load tray icon image from '\(path)'.")
    }
    image.isTemplate = isTemplate
    image.size = Self.menuBarIconSize(for: image.size)
    statusItem?.button?.image = image
  }

  func setIconFromImage(image: any HybridImageSpec, isTemplate: Bool) throws {
    guard let copied = image.nsImage.copy() as? NSImage else {
      throw RuntimeError("Failed to copy image for tray icon.")
    }
    copied.isTemplate = isTemplate
    copied.size = Self.menuBarIconSize(for: copied.size)
    statusItem?.button?.image = copied
  }

  /// Scales an icon to the menu bar's 18-point icon height, keeping its aspect ratio.
  private static func menuBarIconSize(for size: NSSize) -> NSSize {
    let height: CGFloat = 18
    guard size.width > 0, size.height > 0 else { return NSSize(width: height, height: height) }
    return NSSize(width: (size.width * height / size.height).rounded(), height: height)
  }

  func setIconFromSymbol(symbolName: String, isTemplate: Bool) throws {
    guard let image = NSImage(systemSymbolName: symbolName, accessibilityDescription: symbolName) else {
      throw RuntimeError("No system symbol named '\(symbolName)' found for tray icon.")
    }
    image.isTemplate = isTemplate
    statusItem?.button?.image = image
  }

  func setMenu(items: [FlatMenuItem], onClick: any Callback<String, Void>) throws {
    guard !isRemoved else { return }
    let built = try DesktopMenuBuilder.buildMenu(title: "TrayMenu", items: items) { id in
      do {
        try onClick.callSync(id)
      } catch {
        DesktopErrorHandler.report(error)
      }
    }

    if isOpeningMenu, let currentMenu = self.menu {
      // Allow setOnClick handlers to rebuild menu items dynamically as the menu opens.
      currentMenu.removeAllItems()
      currentMenu.autoenablesItems = built.menu.autoenablesItems
      let replacementItems = built.menu.items
      built.menu.removeAllItems()
      for item in replacementItems {
        currentMenu.addItem(item)
      }
      self.menuTarget = built.target
      if currentMenu.items.isEmpty {
        currentMenu.cancelTrackingWithoutAnimation()
        statusItem?.menu = nil
      }
      return
    }

    self.menu?.delegate = nil
    built.menu.delegate = menuDelegate
    self.menu = built.menu
    self.menuTarget = built.target
    syncMenuAttachment()
  }

  func clearMenu() throws {
    if let existing = self.menu {
      if isOpeningMenu {
        existing.cancelTrackingWithoutAnimation()
      }
      if Self.activeTrayMenuForTesting === existing {
        Self.activeTrayMenuForTesting = nil
      }
      existing.delegate = nil
    }
    self.menu = nil
    self.menuTarget = nil
    statusItem?.menu = nil
  }

  func setOnClickListener(listener: (any Callback<TrayClickButton, Void>)?) throws {
    self.clickListener = listener
    syncMenuAttachment()
  }

  func remove() throws {
    removeInternal()
  }

  private func syncMenuAttachment() {
    guard let statusItem else { return }
    // Keep non-empty menus attached directly to statusItem so AppKit (and out-of-process
    // menu bar hosting) opens the menu natively on both left and right click; `menuWillOpen`
    // forwards the click to `clickListener`. When no menu is set, button.action handles clicks.
    if let menu, !menu.items.isEmpty {
      statusItem.menu = menu
    } else {
      statusItem.menu = nil
    }
  }

  private static func currentClickButton() -> TrayClickButton {
    if let override = testingButtonOverride {
      return override
    }
    guard let event = NSApp.currentEvent else { return .left }
    if event.type == .rightMouseUp || event.type == .rightMouseDown {
      return .right
    }
    if (event.type == .leftMouseDown || event.type == .leftMouseUp),
       event.modifierFlags.contains(.control) {
      return .right
    }
    return .left
  }

  private func invokeClickListener(_ button: TrayClickButton) {
    guard let clickListener else { return }
    do {
      try clickListener.callSync(button)
    } catch {
      DesktopErrorHandler.report(error)
    }
  }

  fileprivate func handleMenuWillOpen(_ openingMenu: NSMenu) {
    if Self.isSecondOpenOfSimulatedClick(for: self) {
      openingMenu.cancelTrackingWithoutAnimation()
      return
    }
    Self.activeTrayMenuForTesting = openingMenu
    isOpeningMenu = true
    defer { isOpeningMenu = false }
    invokeClickListener(Self.currentClickButton())
    if isRemoved || self.menu == nil || openingMenu.items.isEmpty {
      openingMenu.cancelTrackingWithoutAnimation()
    }
  }

  fileprivate func handleMenuDidClose(_ closedMenu: NSMenu) {
    if Self.activeTrayMenuForTesting === closedMenu {
      Self.activeTrayMenuForTesting = nil
    }
  }

  fileprivate func handleButtonAction() {
    if let menu, !menu.items.isEmpty, let statusItem {
      // If button.action is triggered directly while a menu is configured, route through
      // statusItem.menu so `menuWillOpen` opens the menu and reports the click once.
      statusItem.menu = menu
      statusItem.button?.performClick(nil)
      return
    }
    invokeClickListener(Self.currentClickButton())
  }

  private func removeInternal() {
    guard !isRemoved else { return }
    isRemoved = true
    Self.activeTrays.removeValue(forKey: ObjectIdentifier(self))
    // A tray created later can reuse this one's address.
    if Self.simulatedClick?.tray == ObjectIdentifier(self) {
      Self.simulatedClick = nil
    }
    if let cleanupID = reloadCleanupID {
      DesktopLifecycleCoordinator.shared.unregisterCleanup(cleanupID)
      reloadCleanupID = nil
    }
    clickListener = nil
    if let existing = menu {
      if isOpeningMenu {
        existing.cancelTrackingWithoutAnimation()
      }
      if Self.activeTrayMenuForTesting === existing {
        Self.activeTrayMenuForTesting = nil
      }
      existing.delegate = nil
    }
    menu = nil
    menuTarget = nil
    menuDelegate.owner = nil
    buttonTarget.owner = nil
    if let item = statusItem {
      item.menu = nil
      item.button?.target = nil
      item.button?.action = nil
      NSStatusBar.system.removeStatusItem(item)
    }
    statusItem = nil
  }
}
