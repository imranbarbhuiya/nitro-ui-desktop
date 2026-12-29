import AppKit
import Foundation
import NitroDesktop
@preconcurrency import UserNotifications

extension SelfTestRunner {
  /// How a tray's menu opened since the last call, for a check that simulated `menuClicks` clicks on a tray with a
  /// menu. A check calls it before its first click, to start from zero, and after its last, once the time a second
  /// open can come has passed.
  ///
  /// A simulated click opens the menu once while it runs, and can open it a second time shortly after it returns. The
  /// test hook closes that second open (at most one per click) and it is fine. More opens during the clicks than
  /// there were clicks with a menu, or any open with no simulated click behind it, fails the check: a tray that opened
  /// its menu twice for one click would show up here. An open menu is closed, so it can't swallow the clicks of the
  /// checks that follow.
  func takeTrayMenuOpenReport(menuClicks: Int) -> (ok: Bool, detail: String) {
    let counts = DesktopDiagnostics.takeTrayMenuOpenCounts()
    var detail = "opens(menuClicks=\(menuClicks)): during=\(counts.duringClicks), secondClosed=\(counts.secondOpensClosed)"
    if counts.unexplainedOpens > 0 {
      DesktopDiagnostics.activeTrayMenu?.cancelTrackingWithoutAnimation()
      detail += ", THE TRAY MENU OPENED \(counts.unexplainedOpens) TIME(S) WITH NO CLICK BEHIND IT"
    }
    if counts.duringClicks > menuClicks {
      detail += ", THE TRAY MENU OPENED MORE THAN ONCE DURING A CLICK"
    }
    let ok = counts.unexplainedOpens == 0 && counts.duringClicks <= menuClicks
    return (ok, detail)
  }

  /// How long a check waits after its last simulated click before it reads `takeTrayMenuOpenReport`. The test hook
  /// closes a second open for 250 ms after a click; this is past that, so a late one is counted.
  static let trayLateOpenWaitMs: UInt64 = 300

  func driveTrayClickAndObserveMenu(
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
    await runScreensAcrossTabsChecks(window: window, contentView: contentView)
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
    // React re-renders the screen some time after a click or a menu action, so each step waits for what it expects
    // to show.
    func rendersButton(_ title: String) async -> Bool {
      await waitUntil { self.findViewContainingText(in: contentView, exact: title) != nil }
    }
    func rendersText(_ prefix: String) async -> Bool {
      await waitUntil { self.findText(in: contentView, prefix: prefix) != nil }
    }
    func rendersTrayClicks(_ count: Int) async -> Bool {
      await waitUntil { self.findText(in: contentView, prefix: "App Menu:")?.contains("clicks: \(count)") ?? false }
    }
    _ = await rendersButton("Install App Menu")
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
      appMenuInstalledLabelOk = await rendersButton("Restore Default App Menu")
      appMenuEventOk = await rendersText("Last Event: Installed App Menu")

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
        appMenuPingFiredOk = await rendersText("Last Event: Menu item: actions.ping clicked")

        actionsSub.performActionForItem(at: 1)
        let toggleShown = await rendersText("Last Event: Toggled check -> true")
        appMenuToggleFiredOk = toggleItem?.state == .on && toggleShown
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
      dockSetLabelOk = await rendersButton("Clear Dock Menu")
      dockSetEventOk = await rendersText("Last Event: Dock menu installed")

      if let dockMenu = delegate.applicationDockMenu(NSApp),
         dockMenu.items.first?.title == "Say Hello from Dock" {
        dockMenu.performActionForItem(at: 0)
        dockItemFiredOk = await rendersText("Last Event: Dock menu item clicked")
      }
    }

    // Capture toggled-on state of Tab:Menus before restoring.
    captureScreenshot(of: contentView, to: "\(captureDir)/menus-toggled-on.png")

    if let restoreBtn = findViewContainingText(in: contentView, exact: "Restore Default App Menu") {
      sendClick(in: window, view: restoreBtn)
      appMenuRestoredLabelOk = await rendersButton("Install App Menu")
      let restoredShown = await rendersText("Last Event: Restored default App Menu")
      let restoredMenu = NSApp.mainMenu
      let actionsGone = !(restoredMenu?.items.contains { $0.submenu?.title == "Actions" } ?? true)
      let windowSub = restoredMenu?.items.first { $0.submenu?.title == "Window" }?.submenu
      let hasShowWindow = windowSub?.items.contains { $0.title == "Show Window" } ?? false
      appMenuRestoredNativeOk = restoredMenu === defaultMainMenu && actionsGone && hasShowWindow && restoredShown
      appMenuUpdateAfterResetRejected = evalJS("globalThis.__nitroDesktopBridge.tryUpdateMenuItem('actions.toggle')") == "false"
    }

    if let clearDockBtn = findViewContainingText(in: contentView, exact: "Clear Dock Menu") {
      sendClick(in: window, view: clearDockBtn)
      dockClearedLabelOk = await rendersButton("Set Dock Menu")
      let clearedShown = await rendersText("Last Event: Cleared Dock menu")
      dockClearedNativeOk = delegate.applicationDockMenu(NSApp) == nil && clearedShown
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
    // What the screen showed after each step, for the report.
    var trayTrace: [String] = []
    func traceTray(_ step: String) {
      let event = findText(in: contentView, prefix: "Last Event:") ?? "<missing>"
      let clicks = findText(in: contentView, prefix: "App Menu:")?.components(separatedBy: "(clicks: ").last?
        .prefix { $0 != ")" } ?? "?"
      trayTrace.append("\(step): '\(event)' clicks=\(clicks)")
    }

    _ = takeTrayMenuOpenReport(menuClicks: 0)
    if let createTrayBtn = findViewContainingText(in: contentView, exact: "Create Tray Item") {
      sendClick(in: window, view: createTrayBtn)
      let removeButtonShown = await rendersButton("Remove Tray Item")
      trayCreatedOk = DesktopDiagnostics.activeTrayCount == 1 && removeButtonShown
      trayHasMenuAttached = DesktopDiagnostics.trayHasAttachedMenu(title: "Nitro")

      // Left-click opens menu ("Tray Ping") AND updates Last Event + click count.
      let leftRes = driveTrayClickAndObserveMenu(trigger: {
        DesktopDiagnostics.simulateTrayLeftClick(title: "Nitro")
      })
      leftClickMenuOk = leftRes.triggered && leftRes.menuObserved && leftRes.titles == ["Tray Ping"]
      let leftEventShown = await rendersText("Last Event: Tray clicked (left)")
      let leftCounted = await rendersTrayClicks(1)
      leftClickEventOk = leftEventShown && leftCounted
      traceTray("left")

      // Right-click also opens menu AND reports 'right'.
      let rightRes = driveTrayClickAndObserveMenu(trigger: {
        DesktopDiagnostics.simulateTrayRightClick(title: "Nitro")
      })
      rightClickMenuOk = rightRes.triggered && rightRes.menuObserved && rightRes.titles == ["Tray Ping"]
      let rightEventShown = await rendersText("Last Event: Tray clicked (right)")
      let rightCounted = await rendersTrayClicks(2)
      rightClickEventOk = rightEventShown && rightCounted
      traceTray("right")

      // Directly invoking button.action on button.target also opens the menu and fires "Tray Ping".
      let actionRes = driveTrayClickAndObserveMenu(
        trigger: { DesktopDiagnostics.invokeTrayButtonAction(title: "Nitro") },
        performItemAt: 0
      )
      buttonActionPathOk = actionRes.triggered && actionRes.menuObserved && actionRes.titles == ["Tray Ping"]
      let pingShown = await rendersText("Last Event: Tray menu ping clicked")
      let actionCounted = await rendersTrayClicks(3)
      trayItemActionOk = pingShown && actionCounted
      traceTray("action")

      // Registering/unregistering the global shortcut must not drop the active tray item.
      if let regBtn = findViewContainingText(in: contentView, exact: "Register Global Shortcut") {
        sendClick(in: window, view: regBtn)
        let registered = await rendersButton("Unregister Global Shortcut")
        let duringShortcut = DesktopDiagnostics.activeTrayCount == 1
        var unregistered = false
        if let unregBtn = findViewContainingText(in: contentView, exact: "Unregister Global Shortcut") {
          sendClick(in: window, view: unregBtn)
          unregistered = await rendersButton("Register Global Shortcut")
        }
        // None of the clicks since the last tray click were on the tray: a tray click delivered a second time shows
        // as a fourth here.
        let clicksUnchanged = findText(in: contentView, prefix: "App Menu:")?.contains("clicks: 3") ?? false
        traySurvivedShortcutToggle =
          registered && unregistered && duringShortcut && DesktopDiagnostics.activeTrayCount == 1 && clicksUnchanged
      }

      if let removeTrayBtn = findViewContainingText(in: contentView, exact: "Remove Tray Item") {
        sendClick(in: window, view: removeTrayBtn)
        let createButtonShown = await rendersButton("Create Tray Item")
        trayRemovedOk = DesktopDiagnostics.activeTrayCount == 0 && createButtonShown
      }
    }

    captureScreenshot(of: contentView, to: "\(captureDir)/menus-restored.png")

    // Left, right and the button action. Removing the tray ended the time a second open can come.
    let menusScreenOpens = takeTrayMenuOpenReport(menuClicks: 3)
    record(
      "desktop.menusScreen.trayMenuAndClickEvents",
      passed: trayCreatedOk && trayHasMenuAttached && leftClickMenuOk && leftClickEventOk
        && rightClickMenuOk && rightClickEventOk && buttonActionPathOk && trayItemActionOk
        && traySurvivedShortcutToggle && trayRemovedOk && menusScreenOpens.ok,
      detail: "\(menusScreenOpens.detail), created=\(trayCreatedOk), attached=\(trayHasMenuAttached), left=\(leftClickMenuOk)/\(leftClickEventOk), right=\(rightClickMenuOk)/\(rightClickEventOk), btnAction=\(buttonActionPathOk), itemHit=\(trayItemActionOk), survivedShortcut=\(traySurvivedShortcutToggle), removed=\(trayRemovedOk), trace=\(trayTrace)"
    )
  }

  /// The App Menu and the child windows outlive the screens that made them, which unmount with their tab.
  private func runScreensAcrossTabsChecks(window: NSWindow, contentView: NSView) async {
    func press(_ title: String) async -> Bool {
      guard await waitUntil({ self.findViewContainingText(in: contentView, exact: title) != nil }),
            let button = findViewContainingText(in: contentView, exact: title) else { return false }
      sendClick(in: window, view: button)
      return true
    }
    func toggleItem() -> NSMenuItem? {
      NSApp.mainMenu?.items.first { $0.submenu?.title == "Actions" }?.submenu?.items.first { $0.title == "Toggle Checkmark" }
    }
    func toggle() {
      guard let item = toggleItem(), let menu = item.menu else { return }
      menu.performActionForItem(at: menu.index(of: item))
    }
    func shows(_ prefix: String) async -> Bool {
      await waitUntil { self.findText(in: contentView, prefix: prefix) != nil }
    }

    guard await clickTab("Tab:Menus", in: window, contentView: contentView) else { return }
    let installed = await press("Install App Menu")
    _ = await shows("Last Event: Installed App Menu")
    _ = await clickTab("Tab:Windows", in: window, contentView: contentView)
    _ = await clickTab("Tab:Menus", in: window, contentView: contentView)
    let checked = toggleItem()?.state == .off
    toggle()
    let eventShown = await shows("Last Event: Toggled check -> \(checked)")
    _ = await press("Restore Default App Menu")
    _ = await press("Install App Menu")
    _ = await shows("Last Event: Installed App Menu")
    let stateKept = toggleItem()?.state == (checked ? .on : .off)
    toggle()
    _ = await press("Restore Default App Menu")
    record(
      "desktop.menusScreen.appMenuAcrossTabs",
      passed: installed && eventShown && stateKept,
      detail: "installed=\(installed), eventShown=\(eventShown), stateKept=\(stateKept)"
    )

    func childWindows() -> [NSWindow] {
      NSApp.windows.filter { $0.title.hasPrefix("Secondary Window #") && $0.isVisible }
    }
    guard await clickTab("Tab:Windows", in: window, contentView: contentView) else { return }
    _ = await press("Open Standard Window")
    _ = await shows("Open Desktop Windows: 1 ")
    _ = await press("Open Standard Window")
    let opened = await shows("Open Desktop Windows: 2 ")
    _ = await clickTab("Tab:Menus", in: window, contentView: contentView)
    _ = await clickTab("Tab:Windows", in: window, contentView: contentView)
    let countKept = await shows("Open Desktop Windows: 2 ")
    childWindows().first?.close()
    let closeCounted = await shows("Open Desktop Windows: 1 ")
    _ = await press("Close All Child Windows")
    let allClosed = await waitUntil { childWindows().isEmpty }
    let noneCounted = await shows("Open Desktop Windows: 0 ")
    childWindows().forEach { $0.close() }
    record(
      "desktop.windowsScreen.childWindowsAcrossTabs",
      passed: opened && countKept && closeCounted && allClosed && noneCounted,
      detail: "opened=\(opened), countKept=\(countKept), closeCounted=\(closeCounted), allClosed=\(allClosed), noneCounted=\(noneCounted)"
    )
  }

  private func runTrayEdgeCaseChecks() async {
    // 1. Dynamic menu update inside setOnClick updates the opening NSMenu in place.
    _ = takeTrayMenuOpenReport(menuClicks: 0)
    _ = evalJS("globalThis.__nitroDesktopBridge.createDynamicTestTray()")
    await sleepMs(40)
    let dynRes = driveTrayClickAndObserveMenu(
      trigger: { DesktopDiagnostics.simulateTrayLeftClick(title: "NitroDynamicTray") },
      performItemAt: 0
    )
    await sleepMs(Self.trayLateOpenWaitMs)
    let dynState = decodeJSONDict(evalJS("globalThis.__nitroDesktopBridge.removeTestTray()"))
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
    let menuLessState = decodeJSONDict(evalJS("globalThis.__nitroDesktopBridge.removeTestTray()"))
    let menuLessButtons = (menuLessState["buttons"] as? [String]) ?? []
    let menuLessOk = detachedOk && menuLessLeft && menuLessRight
      && menuLessButtons == ["left", "right"] && DesktopDiagnostics.activeTrayCount == 0

    // One click with a menu; the two menu-less clicks open nothing.
    let edgeCaseOpens = takeTrayMenuOpenReport(menuClicks: 1)
    record(
      "desktop.tray.dynamicMenuAndMenuLessClick",
      passed: dynOk && menuLessOk && edgeCaseOpens.ok,
      detail: "\(edgeCaseOpens.detail), dynamic=\(dynOk)(titles=\(dynRes.titles),clicks=\(dynClicks),hits=\(dynHits)), menuLess=\(menuLessOk)(detached=\(detachedOk),buttons=\(menuLessButtons))"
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
    // React re-renders the screen some time after each click, so each step waits for what it expects to show.
    func rendersButton(_ title: String) async -> Bool {
      await waitUntil { self.findViewContainingText(in: contentView, exact: title) != nil }
    }
    func rendersText(_ prefix: String) async -> Bool {
      await waitUntil { self.findText(in: contentView, prefix: prefix) != nil }
    }
    _ = await rendersText("Status:")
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
      setLabelFlipped = await rendersButton("Clear Dock Badge")
      setNativeBadgeOk = NSApp.dockTile.badgeLabel == "3"
      setJsBadgeOk = evalJS("globalThis.__nitroDesktopBridge.getDockBadge()") == "3"
      setStatusOk = await rendersText("Status: Set Dock badge to '3'")
      captureScreenshot(of: contentView, to: "\(captureDir)/system-badge-set.png")

      // Immediate second click clears without leaving the tab, then third click sets again.
      if let clearImmediateBtn = findViewContainingText(in: contentView, exact: "Clear Dock Badge") {
        sendClick(in: window, view: clearImmediateBtn)
        let setButtonShown = await rendersButton("Set Dock Badge")
        let clearedShown = await rendersText("Status: Cleared Dock badge")
        immediateClearOk = (NSApp.dockTile.badgeLabel == nil || NSApp.dockTile.badgeLabel == "")
          && setButtonShown && clearedShown
      }
      if let reSetBtn = findViewContainingText(in: contentView, exact: "Set Dock Badge") {
        sendClick(in: window, view: reSetBtn)
        let clearButtonShown = await rendersButton("Clear Dock Badge")
        reSetOk = NSApp.dockTile.badgeLabel == "3" && clearButtonShown
      }

      // Switch away and back to confirm the button initializes from the live Dock badge state.
      if await clickTab("Tab:Counter", in: window, contentView: contentView),
         await clickTab("Tab:System", in: window, contentView: contentView) {
        survivedTabSwitch = await rendersButton("Clear Dock Badge")
      }

      if let clearBtn = findViewContainingText(in: contentView, exact: "Clear Dock Badge") {
        sendClick(in: window, view: clearBtn)
        clearLabelFlipped = await rendersButton("Set Dock Badge")
        clearNativeBadgeOk = NSApp.dockTile.badgeLabel == nil || NSApp.dockTile.badgeLabel == ""
        clearStatusOk = await rendersText("Status: Cleared Dock badge")
      }
    }
    let statusAfter = findText(in: contentView, prefix: "Status:") ?? "<missing>"
    let nativeAfter = NSApp.dockTile.badgeLabel ?? "<nil>"
    captureScreenshot(of: contentView, to: "\(captureDir)/system-badge-cleared.png")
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
    let optionsMatch = info.willPresentOptionsRaw == expectedOptions.rawValue

    DesktopDiagnostics.dispatchNotificationClick(id: "selftest-notif-1", actionId: "default")
    let clickDelivered = await waitUntil {
      let clickJson = self.evalJS("globalThis.__nitroDesktopBridge.getNotificationClickEvents()") ?? "[]"
      return clickJson.contains("selftest-notif-1") && clickJson.contains("default")
    }
    let screenStatusSawClick = await rendersText("Status: Notification clicked")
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
