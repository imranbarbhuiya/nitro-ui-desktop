import AppKit
import Foundation
import NitroDesktop
@preconcurrency import UserNotifications

extension SelfTestRunner {
  private func saveDesktopCapture(of view: NSView, to path: String) {
    view.layoutSubtreeIfNeeded()
    view.window?.displayIfNeeded()
    let bounds = view.bounds
    guard bounds.width > 0, bounds.height > 0,
          let rep = view.bitmapImageRepForCachingDisplay(in: bounds) else {
      return
    }
    view.cacheDisplay(in: bounds, to: rep)
    if let data = rep.representation(using: .png, properties: [:]) {
      try? data.write(to: URL(fileURLWithPath: path))
    }
  }

  private func decodeDesktopJSON(_ json: String?) -> [String: Any] {
    guard let json,
          let data = json.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
      return [:]
    }
    return obj
  }

  private func driveTrayClickAndObserveMenu(
    trigger: () -> Bool,
    performItemAt itemIndex: Int? = nil
  ) -> (triggered: Bool, menuObserved: Bool, titles: [String], disabledStates: [Bool]) {
    final class Observation: @unchecked Sendable {
      var observed = false
      var titles: [String] = []
      var disabledStates: [Bool] = []
    }
    let observation = Observation()
    let dismissTimer = Timer(timeInterval: 0.05, repeats: false) { _ in
      MainActor.assumeIsolated {
        if let trayMenu = DesktopDiagnostics.activeTrayMenu {
          observation.observed = true
          observation.titles = trayMenu.items.map(\.title)
          observation.disabledStates = trayMenu.items.map { !$0.isEnabled }
          if let itemIndex, itemIndex >= 0, itemIndex < trayMenu.items.count {
            trayMenu.performActionForItem(at: itemIndex)
          }
          trayMenu.cancelTrackingWithoutAnimation()
        }
      }
    }
    RunLoop.main.add(dismissTimer, forMode: .common)
    let triggered = trigger()
    dismissTimer.invalidate()
    return (triggered, observation.observed, observation.titles, observation.disabledStates)
  }

  /// End-to-end checks driving the actual Menus and System gallery screen buttons via synthetic NSEvents,
  /// plus tray button action/target, dynamic menu rebuilds, app/dock menu toggles, Dock badge, and
  /// notification delegate foreground presentation (`willPresent`) + `onClick` delivery.
  func runDesktopInteractiveChecks(window: NSWindow, contentView: NSView) async {
    let captureDir = "/private/tmp/nitro-example-fixes/desktop"
    try? FileManager.default.createDirectory(atPath: captureDir, withIntermediateDirectories: true)

    await runMenusScreenInteractiveChecks(window: window, contentView: contentView, captureDir: captureDir)
    await runTrayEdgeCaseChecks()
    await runSystemScreenBadgeAndNotificationChecks(window: window, contentView: contentView, captureDir: captureDir)
  }

  private func runMenusScreenInteractiveChecks(
    window: NSWindow,
    contentView: NSView,
    captureDir: String
  ) async {
    guard await clickTab("Tab:Menus", in: window, contentView: contentView) else {
      record("desktop.menusScreen.togglesAndActions", passed: false, detail: "Could not switch to Tab:Menus")
      return
    }
    await sleepMs(60)
    let defaultMainMenu = NSApp.mainMenu

    // 1. App Menu toggle: Install -> verify items & fire actions -> Restore default.
    var appMenuInstalledLabelOk = false
    var appMenuEventOk = false
    var appMenuStructureOk = false
    var appMenuPingFiredOk = false
    var appMenuToggleFiredOk = false
    var appMenuRestoredLabelOk = false
    var appMenuRestoredNativeOk = false
    var appMenuUpdateAfterResetRejected = false

    if let installBtn = findViewContainingText(in: contentView, exact: "Install App Menu") {
      sendClick(in: window, view: installBtn)
      await sleepMs(80)
      appMenuInstalledLabelOk = findViewContainingText(in: contentView, exact: "Restore Default App Menu") != nil
      appMenuEventOk = findText(in: contentView, prefix: "Last Event: Installed App Menu") != nil

      let currentMenu = NSApp.mainMenu
      let hasEdit = currentMenu?.items.contains { $0.submenu?.title == "Edit" } ?? false
      let actionsSub = currentMenu?.items.first { $0.submenu?.title == "Actions" }?.submenu
      let pingItem = actionsSub?.items.first { $0.title == "Ping from Menu" }
      let toggleItem = actionsSub?.items.first { $0.title == "Toggle Checkmark" }
      let disabledItem = actionsSub?.items.first { $0.title == "Disabled Action" }
      appMenuStructureOk = hasEdit && pingItem != nil && pingItem?.isEnabled == true
        && toggleItem != nil && toggleItem?.state == .off && disabledItem?.isEnabled == false

      if let actionsSub {
        actionsSub.performActionForItem(at: 0)
        await sleepMs(60)
        appMenuPingFiredOk = findText(in: contentView, prefix: "Last Event: Menu item: actions.ping clicked") != nil

        actionsSub.performActionForItem(at: 1)
        await sleepMs(60)
        appMenuToggleFiredOk = toggleItem?.state == .on
          && findText(in: contentView, prefix: "Last Event: Toggled check -> true") != nil
      }
    }

    // 2. Dock Menu toggle: Set -> verify & fire -> Clear.
    var dockSetLabelOk = false
    var dockSetEventOk = false
    var dockItemFiredOk = false
    var dockClearedLabelOk = false
    var dockClearedNativeOk = false

    if let dockBtn = findViewContainingText(in: contentView, exact: "Set Dock Menu") {
      sendClick(in: window, view: dockBtn)
      await sleepMs(80)
      dockSetLabelOk = findViewContainingText(in: contentView, exact: "Clear Dock Menu") != nil
      dockSetEventOk = findText(in: contentView, prefix: "Last Event: Dock menu installed") != nil

      if let dockMenu = delegate.applicationDockMenu(NSApp),
         dockMenu.items.first?.title == "Say Hello from Dock" {
        dockMenu.performActionForItem(at: 0)
        await sleepMs(60)
        dockItemFiredOk = findText(in: contentView, prefix: "Last Event: Dock menu item clicked") != nil
      }
    }

    // Capture toggled-on state of Tab:Menus before restoring.
    saveDesktopCapture(of: contentView, to: "\(captureDir)/menus-toggled-on.png")

    if let restoreBtn = findViewContainingText(in: contentView, exact: "Restore Default App Menu") {
      sendClick(in: window, view: restoreBtn)
      await sleepMs(80)
      appMenuRestoredLabelOk = findViewContainingText(in: contentView, exact: "Install App Menu") != nil
      let restoredMenu = NSApp.mainMenu
      let actionsGone = !(restoredMenu?.items.contains { $0.submenu?.title == "Actions" } ?? true)
      let windowSub = restoredMenu?.items.first { $0.submenu?.title == "Window" }?.submenu
      let hasShowWindow = windowSub?.items.contains { $0.title == "Show Window" } ?? false
      appMenuRestoredNativeOk = restoredMenu === defaultMainMenu && actionsGone && hasShowWindow
        && findText(in: contentView, prefix: "Last Event: Restored default App Menu") != nil
      appMenuUpdateAfterResetRejected = evalJS("globalThis.__nitroDesktopBridge.tryUpdateMenuItem('actions.toggle')") == "false"
    }

    if let clearDockBtn = findViewContainingText(in: contentView, exact: "Clear Dock Menu") {
      sendClick(in: window, view: clearDockBtn)
      await sleepMs(80)
      dockClearedLabelOk = findViewContainingText(in: contentView, exact: "Set Dock Menu") != nil
      dockClearedNativeOk = delegate.applicationDockMenu(NSApp) == nil
        && findText(in: contentView, prefix: "Last Event: Cleared Dock menu") != nil
    }

    record(
      "desktop.menusScreen.appMenuToggleAndFire",
      passed: appMenuInstalledLabelOk && appMenuEventOk && appMenuStructureOk
        && appMenuPingFiredOk && appMenuToggleFiredOk
        && appMenuRestoredLabelOk && appMenuRestoredNativeOk && appMenuUpdateAfterResetRejected,
      detail: "installedLabel=\(appMenuInstalledLabelOk), event=\(appMenuEventOk), structure=\(appMenuStructureOk), ping=\(appMenuPingFiredOk), toggle=\(appMenuToggleFiredOk), restoredLabel=\(appMenuRestoredLabelOk), restoredNative=\(appMenuRestoredNativeOk), updateRejected=\(appMenuUpdateAfterResetRejected)"
    )
    record(
      "desktop.menusScreen.dockMenuToggleAndFire",
      passed: dockSetLabelOk && dockSetEventOk && dockItemFiredOk && dockClearedLabelOk && dockClearedNativeOk,
      detail: "setLabel=\(dockSetLabelOk), setEvent=\(dockSetEventOk), fired=\(dockItemFiredOk), clearedLabel=\(dockClearedLabelOk), clearedNative=\(dockClearedNativeOk)"
    )

    // 3. Tray button on Tab:Menus (sets both setOnClick and setMenu).
    var trayCreatedOk = false
    var trayHasMenuAttached = false
    var leftClickMenuOk = false
    var leftClickEventOk = false
    var trayItemActionOk = false
    var rightClickMenuOk = false
    var rightClickEventOk = false
    var buttonActionPathOk = false
    var traySurvivedShortcutToggle = false
    var trayRemovedOk = false

    if let createTrayBtn = findViewContainingText(in: contentView, exact: "Create Tray Item") {
      sendClick(in: window, view: createTrayBtn)
      await sleepMs(80)
      trayCreatedOk = DesktopDiagnostics.activeTrayCount == 1
        && findViewContainingText(in: contentView, exact: "Remove Tray Item") != nil
      trayHasMenuAttached = DesktopDiagnostics.trayHasAttachedMenu(title: "Nitro")

      // Left-click opens menu ("Tray Ping") AND updates Last Event + click count.
      let leftRes = driveTrayClickAndObserveMenu(trigger: {
        DesktopDiagnostics.simulateTrayLeftClick(title: "Nitro")
      })
      await sleepMs(80)
      leftClickMenuOk = leftRes.triggered && leftRes.menuObserved && leftRes.titles == ["Tray Ping"]
      leftClickEventOk = findText(in: contentView, prefix: "Last Event: Tray clicked (left)") != nil
        && (findText(in: contentView, prefix: "App Menu:")?.contains("clicks: 1") ?? false)

      // Right-click also opens menu AND reports 'right'.
      let rightRes = driveTrayClickAndObserveMenu(trigger: {
        DesktopDiagnostics.simulateTrayRightClick(title: "Nitro")
      })
      await sleepMs(80)
      rightClickMenuOk = rightRes.triggered && rightRes.menuObserved && rightRes.titles == ["Tray Ping"]
      rightClickEventOk = findText(in: contentView, prefix: "Last Event: Tray clicked (right)") != nil
        && (findText(in: contentView, prefix: "App Menu:")?.contains("clicks: 2") ?? false)

      // Directly invoking button.action on button.target also opens the menu and fires "Tray Ping".
      let actionRes = driveTrayClickAndObserveMenu(
        trigger: { DesktopDiagnostics.invokeTrayButtonAction(title: "Nitro") },
        performItemAt: 0
      )
      await sleepMs(80)
      buttonActionPathOk = actionRes.triggered && actionRes.menuObserved && actionRes.titles == ["Tray Ping"]
      trayItemActionOk = findText(in: contentView, prefix: "Last Event: Tray menu ping clicked") != nil
        && (findText(in: contentView, prefix: "App Menu:")?.contains("clicks: 3") ?? false)

      // Registering/unregistering the global shortcut must not drop the active tray item.
      if let regBtn = findViewContainingText(in: contentView, exact: "Register Global Shortcut") {
        sendClick(in: window, view: regBtn)
        await sleepMs(60)
        let duringShortcut = DesktopDiagnostics.activeTrayCount == 1
        if let unregBtn = findViewContainingText(in: contentView, exact: "Unregister Global Shortcut") {
          sendClick(in: window, view: unregBtn)
          await sleepMs(60)
        }
        traySurvivedShortcutToggle = duringShortcut && DesktopDiagnostics.activeTrayCount == 1
      }

      if let removeTrayBtn = findViewContainingText(in: contentView, exact: "Remove Tray Item") {
        sendClick(in: window, view: removeTrayBtn)
        await sleepMs(80)
        trayRemovedOk = DesktopDiagnostics.activeTrayCount == 0
          && findViewContainingText(in: contentView, exact: "Create Tray Item") != nil
      }
    }

    saveDesktopCapture(of: contentView, to: "\(captureDir)/menus-restored.png")

    record(
      "desktop.menusScreen.trayMenuAndClickEvents",
      passed: trayCreatedOk && trayHasMenuAttached && leftClickMenuOk && leftClickEventOk
        && rightClickMenuOk && rightClickEventOk && buttonActionPathOk && trayItemActionOk
        && traySurvivedShortcutToggle && trayRemovedOk,
      detail: "created=\(trayCreatedOk), attached=\(trayHasMenuAttached), left=\(leftClickMenuOk)/\(leftClickEventOk), right=\(rightClickMenuOk)/\(rightClickEventOk), btnAction=\(buttonActionPathOk), itemHit=\(trayItemActionOk), survivedShortcut=\(traySurvivedShortcutToggle), removed=\(trayRemovedOk)"
    )
  }

  private func runTrayEdgeCaseChecks() async {
    // 1. Dynamic menu update inside setOnClick updates the opening NSMenu in place.
    _ = evalJS("globalThis.__nitroDesktopBridge.createDynamicTestTray()")
    await sleepMs(40)
    let dynRes = driveTrayClickAndObserveMenu(
      trigger: { DesktopDiagnostics.simulateTrayLeftClick(title: "NitroDynamicTray") },
      performItemAt: 0
    )
    await sleepMs(40)
    let dynState = decodeDesktopJSON(evalJS("globalThis.__nitroDesktopBridge.removeTestTray()"))
    let dynHits = (dynState["menuItemHits"] as? Int) ?? 0
    let dynClicks = (dynState["clicks"] as? Int) ?? 0
    let dynOk = dynRes.triggered && dynRes.menuObserved
      && dynRes.titles == ["Updated #1 (left)"] && dynClicks == 1 && dynHits == 1

    // 2. Menu-less tray (after clearMenu) still reports clicks via button.action without blocking.
    _ = evalJS("globalThis.__nitroDesktopBridge.createTestTray()")
    _ = evalJS("globalThis.__nitroDesktopBridge.clearTestTrayMenu()")
    await sleepMs(30)
    let detachedOk = !DesktopDiagnostics.trayHasAttachedMenu(title: "NitroSelfTest")
    let menuLessLeft = DesktopDiagnostics.simulateTrayLeftClick(title: "NitroSelfTest")
    let menuLessRight = DesktopDiagnostics.simulateTrayRightClick(title: "NitroSelfTest")
    let menuLessState = decodeDesktopJSON(evalJS("globalThis.__nitroDesktopBridge.removeTestTray()"))
    let menuLessButtons = (menuLessState["buttons"] as? [String]) ?? []
    let menuLessOk = detachedOk && menuLessLeft && menuLessRight
      && menuLessButtons == ["left", "right"] && DesktopDiagnostics.activeTrayCount == 0

    record(
      "desktop.tray.dynamicMenuAndMenuLessClick",
      passed: dynOk && menuLessOk,
      detail: "dynamic=\(dynOk)(titles=\(dynRes.titles),clicks=\(dynClicks),hits=\(dynHits)), menuLess=\(menuLessOk)(detached=\(detachedOk),buttons=\(menuLessButtons))"
    )
  }

  private func runSystemScreenBadgeAndNotificationChecks(
    window: NSWindow,
    contentView: NSView,
    captureDir: String
  ) async {
    guard await clickTab("Tab:System", in: window, contentView: contentView) else {
      record("desktop.systemScreen.dockBadgeToggle", passed: false, detail: "Could not switch to Tab:System")
      return
    }
    await sleepMs(80)
    let previousBadge = NSApp.dockTile.badgeLabel
    NSApp.dockTile.badgeLabel = nil

    var setLabelFlipped = false
    var setNativeBadgeOk = false
    var setJsBadgeOk = false
    var setStatusOk = false
    var immediateClearOk = false
    var reSetOk = false
    var survivedTabSwitch = false
    var clearLabelFlipped = false
    var clearNativeBadgeOk = false
    var clearStatusOk = false

    let statusBefore = findText(in: contentView, prefix: "Status:") ?? "<missing>"
    if let setBtn = findViewContainingText(in: contentView, exact: "Set Dock Badge") {
      sendClick(in: window, view: setBtn)
      await sleepMs(100)
      setLabelFlipped = findViewContainingText(in: contentView, exact: "Clear Dock Badge") != nil
      setNativeBadgeOk = NSApp.dockTile.badgeLabel == "3"
      setJsBadgeOk = evalJS("globalThis.__nitroDesktopBridge.getDockBadge()") == "3"
      setStatusOk = findText(in: contentView, prefix: "Status: Set Dock badge to '3'") != nil
      saveDesktopCapture(of: contentView, to: "\(captureDir)/system-badge-set.png")

      // Immediate second click clears without leaving the tab, then third click sets again.
      if let clearImmediateBtn = findViewContainingText(in: contentView, exact: "Clear Dock Badge") {
        sendClick(in: window, view: clearImmediateBtn)
        await sleepMs(80)
        immediateClearOk = (NSApp.dockTile.badgeLabel == nil || NSApp.dockTile.badgeLabel == "")
          && findViewContainingText(in: contentView, exact: "Set Dock Badge") != nil
          && findText(in: contentView, prefix: "Status: Cleared Dock badge") != nil
      }
      if let reSetBtn = findViewContainingText(in: contentView, exact: "Set Dock Badge") {
        sendClick(in: window, view: reSetBtn)
        await sleepMs(80)
        reSetOk = NSApp.dockTile.badgeLabel == "3"
          && findViewContainingText(in: contentView, exact: "Clear Dock Badge") != nil
      }

      // Switch away and back to confirm the button initializes from the live Dock badge state.
      if await clickTab("Tab:Counter", in: window, contentView: contentView),
         await clickTab("Tab:System", in: window, contentView: contentView) {
        await sleepMs(80)
        survivedTabSwitch = findViewContainingText(in: contentView, exact: "Clear Dock Badge") != nil
      }

      if let clearBtn = findViewContainingText(in: contentView, exact: "Clear Dock Badge") {
        sendClick(in: window, view: clearBtn)
        await sleepMs(100)
        clearLabelFlipped = findViewContainingText(in: contentView, exact: "Set Dock Badge") != nil
        clearNativeBadgeOk = NSApp.dockTile.badgeLabel == nil || NSApp.dockTile.badgeLabel == ""
        clearStatusOk = findText(in: contentView, prefix: "Status: Cleared Dock badge") != nil
      }
    }
    let statusAfter = findText(in: contentView, prefix: "Status:") ?? "<missing>"
    let nativeAfter = NSApp.dockTile.badgeLabel ?? "<nil>"
    saveDesktopCapture(of: contentView, to: "\(captureDir)/system-badge-cleared.png")
    NSApp.dockTile.badgeLabel = previousBadge

    record(
      "desktop.systemScreen.dockBadgeToggle",
      passed: setLabelFlipped && setNativeBadgeOk && setJsBadgeOk && setStatusOk
        && immediateClearOk && reSetOk
        && survivedTabSwitch && clearLabelFlipped && clearNativeBadgeOk && clearStatusOk,
      detail: "setLabel=\(setLabelFlipped), setNative=\(setNativeBadgeOk), setJS=\(setJsBadgeOk), setStatus=\(setStatusOk), immediateClear=\(immediateClearOk), reSet=\(reSetOk), tabSwitch=\(survivedTabSwitch), clearLabel=\(clearLabelFlipped), clearNative=\(clearNativeBadgeOk), clearStatus=\(clearStatusOk), before='\(statusBefore)', after='\(statusAfter)', nativeAfter='\(nativeAfter)'"
    )

    // Notifications: verify UNUserNotificationCenter delegate ObjC selectors, willPresent options,
    // current UNNotificationSettings (no prompt), and onClick listener delivery.
    _ = evalJS("globalThis.__nitroDesktopBridge.setupNotificationClickProbe()")
    let info = DesktopDiagnostics.inspectNotificationDelegate()
    let expectedOptions = UNNotificationPresentationOptions([.banner, .list])
    let observedOptions = UNNotificationPresentationOptions(rawValue: info.willPresentOptionsRaw)
    let optionsMatch = observedOptions.contains(.banner)
      && observedOptions.contains(.list)
      && !observedOptions.contains(.sound)
      && info.willPresentOptionsRaw == expectedOptions.rawValue

    DesktopDiagnostics.dispatchNotificationClick(id: "selftest-notif-1", actionId: "default")
    await sleepMs(60)
    let clickJson = evalJS("globalThis.__nitroDesktopBridge.getNotificationClickEvents()") ?? "[]"
    let clickDelivered = clickJson.contains("selftest-notif-1") && clickJson.contains("default")
    let screenStatusSawClick = findText(in: contentView, prefix: "Status: Notification clicked") != nil
    _ = evalJS("globalThis.__nitroDesktopBridge.cleanupNotificationClickProbe()")

    var settingsSummary = "unavailable"
    if info.isCenterAvailable {
      settingsSummary = await withCheckedContinuation { continuation in
        UNUserNotificationCenter.current().getNotificationSettings { settings in
          continuation.resume(
            returning: "auth=\(settings.authorizationStatus.rawValue),alert=\(settings.alertSetting.rawValue),badge=\(settings.badgeSetting.rawValue),style=\(settings.alertStyle.rawValue)"
          )
        }
      }
    }

    record(
      "desktop.notifications.delegateWillPresentAndClick",
      passed: info.isCenterAvailable && info.isDelegateInstalled
        && info.respondsToWillPresent && info.respondsToDidReceive
        && optionsMatch && clickDelivered && screenStatusSawClick,
      detail: "avail=\(info.isCenterAvailable), installed=\(info.isDelegateInstalled), willPresent=\(info.respondsToWillPresent), didReceive=\(info.respondsToDidReceive), optsRaw=\(info.willPresentOptionsRaw)/\(expectedOptions.rawValue), clickDelivered=\(clickDelivered), screenClickStatus=\(screenStatusSawClick), settings=(\(settingsSummary))"
    )
  }
}
