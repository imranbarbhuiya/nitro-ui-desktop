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
  nonisolated(unsafe) private static var activeTrays: [ObjectIdentifier: WeakTrayBox] = [:]
  nonisolated(unsafe) static var activeTrayMenuForTesting: NSMenu?
  nonisolated(unsafe) private static var testingButtonOverride: TrayClickButton?

  private final class WeakTrayBox {
    weak var tray: HybridDesktopTray?
    init(_ tray: HybridDesktopTray) { self.tray = tray }
  }

  private static func findActiveTray(title: String) -> HybridDesktopTray? {
    activeTrays = activeTrays.filter { $0.value.tray != nil }
    for box in activeTrays.values {
      if let tray = box.tray, !tray.isRemoved, tray.title == title {
        return tray
      }
    }
    return nil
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
    button.performClick(nil)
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
    return NSApp.sendAction(action, to: target, from: button)
  }

  public static var activeTrayCountForTesting: Int {
    activeTrays = activeTrays.filter { $0.value.tray != nil && $0.value.tray?.isRemoved == false }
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
    if let iconPath = options.iconPath, !iconPath.isEmpty {
      try setIconFromFile(path: iconPath, isTemplate: isTemplate)
    } else if let symbolName = options.symbolName, !symbolName.isEmpty {
      try setIconFromSymbol(symbolName: symbolName, isTemplate: isTemplate)
    }

    reloadCleanupID = DesktopLifecycleCoordinator.shared.registerCleanup { [weak self] in
      try? self?.remove()
    }
    Self.activeTrays[ObjectIdentifier(self)] = WeakTrayBox(self)
  }

  deinit {
    if let cleanupID = reloadCleanupID {
      DesktopLifecycleCoordinator.shared.unregisterCleanup(cleanupID)
    }
    if !isRemoved {
      removeInternal()
    }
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
    image.size = NSSize(width: 18, height: 18)
    statusItem?.button?.image = image
  }

  func setIconFromImage(image: any HybridImageSpec, isTemplate: Bool) throws {
    guard let copied = image.nsImage.copy() as? NSImage else {
      throw RuntimeError("Failed to copy image for tray icon.")
    }
    copied.isTemplate = isTemplate
    copied.size = NSSize(width: 18, height: 18)
    statusItem?.button?.image = copied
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
    let built = DesktopMenuBuilder.buildMenu(title: "TrayMenu", items: items) { id in
      do {
        try onClick.callSync(id)
      } catch {
        DesktopErrorHandler.report(error)
      }
    }
    DesktopMenuBuilder.configureAutoEnable(menu: built.menu)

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
