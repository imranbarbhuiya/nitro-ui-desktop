internal import AppKit
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer

@objc private protocol DesktopEditUndoActions {
  func undo(_ sender: Any?)
  func redo(_ sender: Any?)
}

internal final class DesktopMenuTarget: NSObject {
  let onTrigger: (String) -> Void

  init(onTrigger: @escaping (String) -> Void) {
    self.onTrigger = onTrigger
    super.init()
  }

  @objc func handleMenuItem(_ sender: NSMenuItem) {
    guard let id = sender.representedObject as? String else { return }
    onTrigger(id)
  }
}

/// Shared AppKit NSMenu builder and dynamic-update registry used by App menu bar,
/// context menus, Dock menu, and Tray menus.
enum DesktopMenuBuilder {
  nonisolated(unsafe) private static var appMenuItemsByID: [String: NSMenuItem] = [:]
  nonisolated(unsafe) private static var appMenuTarget: DesktopMenuTarget?
  nonisolated(unsafe) private static var defaultAppMenu: NSMenu?
  nonisolated(unsafe) private static var defaultWindowsMenu: NSMenu?
  nonisolated(unsafe) private static var hasSavedDefaultAppMenu = false
  nonisolated(unsafe) private static var hasReloadCleanup = false
  nonisolated(unsafe) private static var dockMenuTarget: DesktopMenuTarget?
  nonisolated(unsafe) private static var dockMenu: NSMenu?
  nonisolated(unsafe) private static var activeContextTarget: DesktopMenuTarget?
  nonisolated(unsafe) static var activeContextMenuForTesting: NSMenu?

  private static func ensureReloadCleanup() {
    guard !hasReloadCleanup else { return }
    hasReloadCleanup = true
    _ = DesktopLifecycleCoordinator.shared.registerCleanup {
      hasReloadCleanup = false
      resetApplicationMenu()
      clearDockMenu()
    }
  }

  static func buildMenu(
    title: String,
    items: [FlatMenuItem],
    onClick: @escaping (String) -> Void,
    trackForUpdates: Bool = false
  ) -> (menu: NSMenu, target: DesktopMenuTarget) {
    let target = DesktopMenuTarget(onTrigger: onClick)
    var childrenByParent: [String: [FlatMenuItem]] = [:]
    var roots: [FlatMenuItem] = []

    for item in items {
      if let parentId = item.parentId, !parentId.isEmpty {
        childrenByParent[parentId, default: []].append(item)
      } else {
        roots.append(item)
      }
    }

    if trackForUpdates {
      appMenuItemsByID.removeAll()
    }

    let rootMenu = NSMenu(title: title)
    rootMenu.autoenablesItems = true
    populate(
      menu: rootMenu,
      items: roots,
      childrenByParent: childrenByParent,
      target: target,
      trackForUpdates: trackForUpdates
    )
    return (rootMenu, target)
  }

  private static func populate(
    menu: NSMenu,
    items: [FlatMenuItem],
    childrenByParent: [String: [FlatMenuItem]],
    target: DesktopMenuTarget,
    trackForUpdates: Bool
  ) {
    for item in items {
      if item.type == .separator {
        menu.addItem(.separator())
        continue
      }

      let nsItem = makeMenuItem(item: item, target: target)
      if let children = childrenByParent[item.id], !children.isEmpty {
        let submenu = NSMenu(title: item.label ?? "")
        submenu.autoenablesItems = true
        populate(
          menu: submenu,
          items: children,
          childrenByParent: childrenByParent,
          target: target,
          trackForUpdates: trackForUpdates
        )
        nsItem.submenu = submenu
        nsItem.action = nil
        nsItem.target = nil
      } else if item.type == .submenu {
        nsItem.submenu = NSMenu(title: item.label ?? "")
        nsItem.action = nil
        nsItem.target = nil
      }

      if trackForUpdates {
        appMenuItemsByID[item.id] = nsItem
      }
      menu.addItem(nsItem)
    }
  }

  private static func makeMenuItem(item: FlatMenuItem, target: DesktopMenuTarget) -> NSMenuItem {
    let role = item.role ?? .none
    let parsedShortcut = item.shortcut.flatMap(parseShortcut)
    let defaultShortcut = defaultShortcutForRole(role)
    let keyEquivalent = parsedShortcut?.key ?? defaultShortcut?.key ?? ""
    let modifiers = parsedShortcut?.modifiers ?? defaultShortcut?.modifiers ?? []

    let title = item.label ?? defaultTitleForRole(role)
    let nsItem = NSMenuItem(title: title, action: nil, keyEquivalent: keyEquivalent)
    if !keyEquivalent.isEmpty {
      nsItem.keyEquivalentModifierMask = modifiers
    }
    nsItem.representedObject = item.id

    if let selector = selectorForRole(role) {
      nsItem.action = selector
      nsItem.target = roleTarget(role)
    } else if item.type == .normal {
      nsItem.action = #selector(DesktopMenuTarget.handleMenuItem(_:))
      nsItem.target = target
    }

    if let enabled = item.enabled {
      nsItem.isEnabled = enabled
      if !enabled {
        // Prevent autoenablesItems from re-enabling explicitly disabled custom items.
        nsItem.menu?.autoenablesItems = false
      }
    }
    if let checked = item.checked {
      nsItem.state = checked ? .on : .off
    }
    return nsItem
  }

  static func setApplicationMenu(
    items: [FlatMenuItem],
    mergeDefaultEditMenu: Bool,
    onClick: @escaping (String) -> Void
  ) {
    if !hasSavedDefaultAppMenu {
      defaultAppMenu = NSApp.mainMenu
      defaultWindowsMenu = NSApp.windowsMenu
      hasSavedDefaultAppMenu = true
    }
    ensureReloadCleanup()

    let built = buildMenu(title: "MainMenu", items: items, onClick: onClick, trackForUpdates: true)
    appMenuTarget = built.target

    if mergeDefaultEditMenu && !hasEditMenu(items: items) {
      let editMenuItem = makeDefaultEditMenuItem()
      let insertIndex = min(1, built.menu.items.count)
      built.menu.insertItem(editMenuItem, at: insertIndex)
    }

    // Ensure custom menus with explicitly disabled items respect `isEnabled = false`
    // while keeping role-based menus (Edit, Window) auto-validated via responder chain.
    configureAutoEnable(menu: built.menu)

    NSApp.mainMenu = built.menu
    if let windowItem = built.menu.items.first(where: { $0.submenu?.title == "Window" }),
       let windowSubmenu = windowItem.submenu {
      NSApp.windowsMenu = windowSubmenu
    }
  }

  static func resetApplicationMenu() {
    appMenuItemsByID.removeAll()
    appMenuTarget = nil
    guard hasSavedDefaultAppMenu else { return }
    NSApp.mainMenu = defaultAppMenu
    NSApp.windowsMenu = defaultWindowsMenu
  }

  static func updateMenuItem(
    id: String,
    label: String?,
    enabled: Bool?,
    checked: Bool?
  ) -> Bool {
    guard let nsItem = appMenuItemsByID[id] else {
      return false
    }
    if let label {
      nsItem.title = label
    }
    if let enabled {
      nsItem.isEnabled = enabled
      if nsItem.target === appMenuTarget {
        nsItem.menu?.autoenablesItems = false
      }
    }
    if let checked {
      nsItem.state = checked ? .on : .off
    }
    return true
  }

  static func showContextMenu(
    items: [FlatMenuItem],
    x: Double,
    y: Double,
    view: NSView?,
    onClick: @escaping (String) -> Void
  ) {
    let built = buildMenu(title: "ContextMenu", items: items, onClick: onClick, trackForUpdates: false)
    configureAutoEnable(menu: built.menu)
    activeContextTarget = built.target
    activeContextMenuForTesting = built.menu
    defer {
      activeContextMenuForTesting = nil
      activeContextTarget = nil
    }

    if let view {
      let point = NSPoint(x: x, y: y)
      built.menu.popUp(positioning: nil, at: point, in: view)
    } else {
      let screenHeight = NSScreen.screens.first?.frame.maxY ?? 900
      let location = NSPoint(x: x, y: screenHeight - y)
      built.menu.popUp(positioning: nil, at: location, in: nil)
    }
  }

  static func setDockMenu(items: [FlatMenuItem], onClick: @escaping (String) -> Void) {
    DesktopLifecycleCoordinator.shared.ensureInstalled()
    ensureReloadCleanup()
    let built = buildMenu(title: "DockMenu", items: items, onClick: onClick, trackForUpdates: false)
    configureAutoEnable(menu: built.menu)
    dockMenu = built.menu
    dockMenuTarget = built.target
    if let host = NSApp?.delegate as? any NitroDesktopHostDelegate {
      host.dockMenuProvider = {
        return dockMenu
      }
    }
  }

  static func clearDockMenu() {
    dockMenu = nil
    dockMenuTarget = nil
    if let host = NSApp?.delegate as? any NitroDesktopHostDelegate {
      host.dockMenuProvider = nil
    }
  }

  static func configureAutoEnable(menu: NSMenu) {
    var hasExplicitlyDisabledCustom = false
    for item in menu.items {
      if item.target is DesktopMenuTarget && !item.isEnabled {
        hasExplicitlyDisabledCustom = true
      }
      if let sub = item.submenu {
        configureAutoEnable(menu: sub)
      }
    }
    if hasExplicitlyDisabledCustom {
      menu.autoenablesItems = false
    }
  }

  private static func hasEditMenu(items: [FlatMenuItem]) -> Bool {
    for item in items {
      if (item.parentId == nil || item.parentId == ""), item.label?.lowercased() == "edit" {
        return true
      }
      if let role = item.role {
        switch role {
        case .undo, .redo, .cut, .copy, .paste, .delete, .selectall:
          return true
        default:
          break
        }
      }
    }
    return false
  }

  private static func makeDefaultEditMenuItem() -> NSMenuItem {
    let editItem = NSMenuItem(title: "Edit", action: nil, keyEquivalent: "")
    let editMenu = NSMenu(title: "Edit")
    editMenu.addItem(NSMenuItem(title: "Undo", action: #selector(DesktopEditUndoActions.undo(_:)), keyEquivalent: "z"))
    let redoItem = NSMenuItem(title: "Redo", action: #selector(DesktopEditUndoActions.redo(_:)), keyEquivalent: "z")
    redoItem.keyEquivalentModifierMask = [.command, .shift]
    editMenu.addItem(redoItem)
    editMenu.addItem(.separator())
    editMenu.addItem(NSMenuItem(title: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x"))
    editMenu.addItem(NSMenuItem(title: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c"))
    editMenu.addItem(NSMenuItem(title: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v"))
    editMenu.addItem(NSMenuItem(title: "Delete", action: #selector(NSText.delete(_:)), keyEquivalent: ""))
    editMenu.addItem(NSMenuItem(title: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a"))
    editItem.submenu = editMenu
    return editItem
  }

  private static func selectorForRole(_ role: MenuItemRole) -> Selector? {
    switch role {
    case .none: return nil
    case .about: return #selector(NSApplication.orderFrontStandardAboutPanel(_:))
    case .hide: return #selector(NSApplication.hide(_:))
    case .hideothers: return #selector(NSApplication.hideOtherApplications(_:))
    case .unhide: return #selector(NSApplication.unhideAllApplications(_:))
    case .quit: return #selector(NSApplication.terminate(_:))
    case .undo: return #selector(DesktopEditUndoActions.undo(_:))
    case .redo: return #selector(DesktopEditUndoActions.redo(_:))
    case .cut: return #selector(NSText.cut(_:))
    case .copy: return #selector(NSText.copy(_:))
    case .paste: return #selector(NSText.paste(_:))
    case .delete: return #selector(NSText.delete(_:))
    case .selectall: return #selector(NSText.selectAll(_:))
    case .close: return #selector(NSWindow.performClose(_:))
    case .minimize: return #selector(NSWindow.performMiniaturize(_:))
    case .zoom: return #selector(NSWindow.performZoom(_:))
    case .togglefullscreen: return #selector(NSWindow.toggleFullScreen(_:))
    case .front: return #selector(NSApplication.arrangeInFront(_:))
    }
  }

  private static func roleTarget(_ role: MenuItemRole) -> AnyObject? {
    switch role {
    case .about, .hide, .hideothers, .unhide, .quit, .front:
      return NSApp
    default:
      // Nil target walks the AppKit responder chain (firstResponder -> window -> app).
      return nil
    }
  }

  private static func defaultTitleForRole(_ role: MenuItemRole) -> String {
    let appName = (NSApp?.delegate as? any NitroDesktopHostDelegate)?.windowTitle ?? "App"
    switch role {
    case .none: return ""
    case .about: return "About \(appName)"
    case .hide: return "Hide \(appName)"
    case .hideothers: return "Hide Others"
    case .unhide: return "Show All"
    case .quit: return "Quit \(appName)"
    case .undo: return "Undo"
    case .redo: return "Redo"
    case .cut: return "Cut"
    case .copy: return "Copy"
    case .paste: return "Paste"
    case .delete: return "Delete"
    case .selectall: return "Select All"
    case .close: return "Close"
    case .minimize: return "Minimize"
    case .zoom: return "Zoom"
    case .togglefullscreen: return "Enter Full Screen"
    case .front: return "Bring All to Front"
    }
  }

  private static func defaultShortcutForRole(_ role: MenuItemRole) -> (key: String, modifiers: NSEvent.ModifierFlags)? {
    switch role {
    case .hide: return ("h", [.command])
    case .hideothers: return ("h", [.command, .option])
    case .quit: return ("q", [.command])
    case .undo: return ("z", [.command])
    case .redo: return ("z", [.command, .shift])
    case .cut: return ("x", [.command])
    case .copy: return ("c", [.command])
    case .paste: return ("v", [.command])
    case .selectall: return ("a", [.command])
    case .close: return ("w", [.command])
    case .minimize: return ("m", [.command])
    case .togglefullscreen: return ("f", [.command, .control])
    default: return nil
    }
  }

  static func parseShortcut(_ shortcut: String) -> (key: String, modifiers: NSEvent.ModifierFlags)? {
    let tokens = shortcut.split(separator: "+").map { $0.trimmingCharacters(in: .whitespaces) }
    guard !tokens.isEmpty else { return nil }
    var modifiers: NSEvent.ModifierFlags = []
    var keyToken: String?
    for token in tokens {
      switch token.lowercased() {
      case "cmd", "command", "meta", "super", "cmdorctrl", "commandorcontrol":
        modifiers.insert(.command)
      case "ctrl", "control":
        modifiers.insert(.control)
      case "alt", "option", "opt":
        modifiers.insert(.option)
      case "shift":
        modifiers.insert(.shift)
      default:
        keyToken = token
      }
    }
    guard let key = keyToken, !key.isEmpty else { return nil }
    let mappedKey: String
    switch key.lowercased() {
    case "return", "enter": mappedKey = "\r"
    case "tab": mappedKey = "\t"
    case "escape", "esc": mappedKey = "\u{1B}"
    case "backspace": mappedKey = "\u{08}"
    case "delete": mappedKey = String(UnicodeScalar(NSDeleteCharacter)!)
    case "space": mappedKey = " "
    case "up": mappedKey = String(UnicodeScalar(NSUpArrowFunctionKey)!)
    case "down": mappedKey = String(UnicodeScalar(NSDownArrowFunctionKey)!)
    case "left": mappedKey = String(UnicodeScalar(NSLeftArrowFunctionKey)!)
    case "right": mappedKey = String(UnicodeScalar(NSRightArrowFunctionKey)!)
    default: mappedKey = key.lowercased()
    }
    return (mappedKey, modifiers)
  }
}

final class HybridDesktopMenu: HybridNativeDesktopMenuSpec {
  static func setApplicationMenu(
    items: [FlatMenuItem],
    mergeDefaultEditMenu: Bool,
    onClick: any Callback<String, Void>
  ) throws {
    DesktopMenuBuilder.setApplicationMenu(
      items: items,
      mergeDefaultEditMenu: mergeDefaultEditMenu
    ) { id in
      do {
        try onClick.callSync(id)
      } catch {
        DesktopErrorHandler.report(error)
      }
    }
  }

  static func resetApplicationMenu() throws {
    DesktopMenuBuilder.resetApplicationMenu()
  }

  static func updateMenuItem(
    id: String,
    label: String?,
    enabled: Bool?,
    checked: Bool?
  ) throws -> Bool {
    return DesktopMenuBuilder.updateMenuItem(id: id, label: label, enabled: enabled, checked: checked)
  }

  static func showContextMenu(
    items: [FlatMenuItem],
    x: Double,
    y: Double,
    view: (any HybridViewSpec)?,
    onClick: any Callback<String, Void>
  ) throws {
    DesktopMenuBuilder.showContextMenu(items: items, x: x, y: y, view: view?.view) { id in
      do {
        try onClick.callSync(id)
      } catch {
        DesktopErrorHandler.report(error)
      }
    }
  }

  static func setDockMenu(items: [FlatMenuItem], onClick: any Callback<String, Void>) throws {
    DesktopMenuBuilder.setDockMenu(items: items) { id in
      do {
        try onClick.callSync(id)
      } catch {
        DesktopErrorHandler.report(error)
      }
    }
  }

  static func clearDockMenu() throws {
    DesktopMenuBuilder.clearDockMenu()
  }
}
