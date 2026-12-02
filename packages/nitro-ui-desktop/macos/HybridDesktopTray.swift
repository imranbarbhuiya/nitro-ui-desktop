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

final class HybridDesktopTray: HybridNativeDesktopTraySpec {
  nonisolated(unsafe) private static var activeTrays: [ObjectIdentifier: WeakTrayBox] = [:]

  private final class WeakTrayBox {
    weak var tray: HybridDesktopTray?
    init(_ tray: HybridDesktopTray) { self.tray = tray }
  }

  public static func simulateLeftClickForTesting(title: String) -> Bool {
    activeTrays = activeTrays.filter { $0.value.tray != nil }
    for box in activeTrays.values {
      if let tray = box.tray, !tray.isRemoved, tray.title == title, let button = tray.statusItem?.button {
        button.performClick(nil)
        return true
      }
    }
    return false
  }

  public static var activeTrayCountForTesting: Int {
    activeTrays = activeTrays.filter { $0.value.tray != nil && $0.value.tray?.isRemoved == false }
    return activeTrays.count
  }

  private var statusItem: NSStatusItem?
  private let buttonTarget = TrayButtonTarget()
  private var menu: NSMenu?
  private var menuTarget: AnyObject?
  private var clickListener: (any Callback<TrayClickButton, Void>)?
  private var reloadCleanupID: UUID?
  private(set) var isRemoved = false

  init(options: TrayOptions) throws {
    try super.init()
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    self.statusItem = item
    buttonTarget.owner = self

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
    self.menu = built.menu
    self.menuTarget = built.target
    syncMenuAttachment()
  }

  func clearMenu() throws {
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
    // When a click listener is registered, keep statusItem.menu nil so button.action fires;
    // right-click then opens `menu` via popUpMenu. Without a click listener, attach directly.
    if clickListener != nil {
      statusItem.menu = nil
    } else {
      statusItem.menu = menu
    }
  }

  fileprivate func handleButtonAction() {
    let eventType = NSApp.currentEvent?.type
    let button: TrayClickButton = (eventType == .rightMouseUp || eventType == .rightMouseDown) ? .right : .left
    if button == .right, let menu, let statusItem {
      statusItem.menu = menu
      statusItem.button?.performClick(nil)
      statusItem.menu = nil
      return
    }
    if let clickListener {
      do {
        try clickListener.callSync(button)
      } catch {
        DesktopErrorHandler.report(error)
      }
    }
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
    menu = nil
    menuTarget = nil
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
