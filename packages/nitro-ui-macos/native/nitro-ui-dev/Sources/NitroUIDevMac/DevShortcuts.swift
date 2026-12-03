#if DEBUG
import AppKit

/// Registers Cmd+R (Reload) and Cmd+D (Dev Menu) in Debug builds via the menu bar and a local key monitor.
@MainActor
final class DevShortcuts: NSObject {
  static let shared = DevShortcuts()

  private var installed = false
  private var keyMonitor: Any?

  private override init() {
    super.init()
  }

  func install() {
    installMenuItems()
    guard installed == false else { return }
    installed = true
    keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
      guard let self else { return event }
      let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
      guard flags == [.command], let chars = event.charactersIgnoringModifiers?.lowercased() else {
        return event
      }
      if chars == "r" {
        self.triggerReload(nil)
        return nil
      }
      if chars == "d" {
        self.triggerToggleDevMenu(nil)
        return nil
      }
      return event
    }
  }

  private func installMenuItems() {
    guard let mainMenu = NSApp.mainMenu else { return }
    let menuTitle = "Developer"
    if mainMenu.items.contains(where: { $0.submenu?.title == menuTitle }) {
      return
    }
    let devMenuItem = NSMenuItem()
    let devMenu = NSMenu(title: menuTitle)

    let reloadItem = NSMenuItem(title: "Reload", action: #selector(triggerReload(_:)), keyEquivalent: "r")
    reloadItem.target = self
    devMenu.addItem(reloadItem)

    let menuToggleItem = NSMenuItem(title: "Toggle Dev Menu", action: #selector(triggerToggleDevMenu(_:)), keyEquivalent: "d")
    menuToggleItem.target = self
    devMenu.addItem(menuToggleItem)

    let switchServerItem = NSMenuItem(title: "Change Dev Server…", action: #selector(triggerSwitchServer(_:)), keyEquivalent: "D")
    switchServerItem.keyEquivalentModifierMask = [.command, .shift]
    switchServerItem.target = self
    devMenu.addItem(switchServerItem)

    devMenuItem.submenu = devMenu
    mainMenu.addItem(devMenuItem)
  }

  @objc func triggerReload(_ sender: Any?) {
    DevMenu.shared.hide()
    DevSession.shared.triggerReload()
  }

  @objc func triggerToggleDevMenu(_ sender: Any?) {
    DevMenu.shared.toggle()
  }

  @objc func triggerSwitchServer(_ sender: Any?) {
    DevMenu.shared.hide()
    if let onSwitch = DevMenu.shared.onSwitchServer {
      onSwitch()
    } else {
      Launcher.shared.show(onOpen: { url, saved in
        DevSession.shared.pendingServer = (url, saved)
        DevSession.shared.triggerReload()
      }, onClose: nil)
    }
  }
}
#endif
