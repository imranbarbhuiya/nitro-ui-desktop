import AppKit
import Foundation
import NitroDesktop
@_spi(Testing) import NitroUINavigation
import NitroUIRenderer

extension SelfTestRunner {
  private final class WeakRef<T: AnyObject> {
    weak var value: T?
    init(_ value: T?) { self.value = value }
  }

  private func evalJSON(_ expression: String) -> [String: Any]? {
    guard let raw = evalJS("JSON.stringify(\(expression))"),
          let data = raw.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
      return nil
    }
    return obj
  }

  private func triggerControlAction(_ control: NSControl) {
    if let action = control.action {
      _ = control.sendAction(action, to: control.target)
    }
  }

  // MARK: - Native AppKit Controls & WindowToolbar

  func runNativeControlsChecks(window: NSWindow, contentView: NSView) async {
    guard await clickTab("Tab:Controls", in: window, contentView: contentView) else { return }
    await sleepMs(200)
    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()

    let weakRefs = await exerciseNativeControlsAndCaptureWeakRefs(window: window, contentView: contentView)

    // 6. Dispose / leak verification via weak refs after unmounting controls & toolbar.
    _ = evalJS("globalThis.__nitroControlsBridge.setMounted(false); 'ok'")
    for _ in 0 ..< 10 {
      delegate.activeRuntime?.handleMemoryPressure()
      window.layoutIfNeeded()
      window.displayIfNeeded()
      CATransaction.flush()
      await sleepMs(60)
    }
    let toolbarDetached = window.toolbar == nil
    let stillAlive = weakRefs.compactMap { name, box -> String? in
      guard let obj = box.value else { return nil }
      if let ov = obj as? NSOutlineView {
        return "\(name)(sv=\(ov.superview != nil),win=\(ov.window != nil),del=\(ov.delegate != nil))"
      }
      if let tb = obj as? NSToolbar {
        return "\(name)(del=\(tb.delegate != nil))"
      }
      return name
    }
    let sleepState = DisplaySleepState.current()
    if toolbarDetached && stillAlive == ["toolbar(del=false)"] && sleepState.isDisplayAsleepOrLocked {
      recordSkipped(
        "controls.unmountAndLeakFree",
        detail: "\(sleepState.description); AppKit retains detached NSToolbar until display wakes (toolbarDetached=true, delegate=nil)"
      )
    } else {
      record(
        "controls.unmountAndLeakFree",
        passed: toolbarDetached && stillAlive.isEmpty,
        detail: "toolbarDetached=\(toolbarDetached) stillAlive=\(stillAlive)"
      )
    }
  }

  private func exerciseNativeControlsAndCaptureWeakRefs(
    window: NSWindow,
    contentView: NSView
  ) async -> [(String, WeakRef<AnyObject>)] {

    let views = allSubviews(in: contentView)
    let buttons = views.compactMap { $0 as? NSButton }
    let segmented = views.compactMap { $0 as? NSSegmentedControl }.first
    let switchCtrl = views.compactMap { $0 as? NSSwitch }.first
    let slider = views.compactMap { $0 as? NSSlider }.first
    let stepper = views.compactMap { $0 as? NSStepper }.first
    let popUp = views.compactMap { $0 as? NSPopUpButton }.first
    let comboBox = views.compactMap { $0 as? NSComboBox }.first
    let searchField = views.compactMap { $0 as? NSSearchField }.first
    let indicators = views.compactMap { $0 as? NSProgressIndicator }
    let datePicker = views.compactMap { $0 as? NSDatePicker }.first
    let colorWell = views.compactMap { $0 as? NSColorWell }.first
    let outlineView = views.compactMap { $0 as? NSOutlineView }.first

    let pushBtn = buttons.first { $0.title == "Push Action" }
    let glassBtn = buttons.first { $0.title == "Glass" }
    let toggleBtn = buttons.first { $0.title == "Toggle Pin" }
    let checkboxBtn = buttons.first { $0.title == "Enable notifications" }
    let radioStandard = buttons.first { $0.title == "Standard" }
    let radioRelaxed = buttons.first { $0.title == "Relaxed" }

    let barIndicator = indicators.first { $0.style == .bar }
    let spinnerIndicator = indicators.first { $0.style == .spinning }

    // 1. Presence & Starlight intrinsic measurement check (every control measured > 0).
    let measuredControls: [(String, NSView?)] = [
      ("pushBtn", pushBtn),
      ("glassBtn", glassBtn),
      ("toggleBtn", toggleBtn),
      ("segmented", segmented),
      ("switch", switchCtrl),
      ("checkbox", checkboxBtn),
      ("radioStandard", radioStandard),
      ("slider", slider),
      ("stepper", stepper),
      ("popUp", popUp),
      ("comboBox", comboBox),
      ("searchField", searchField),
      ("progressBar", barIndicator),
      ("progressSpinner", spinnerIndicator),
      ("datePicker", datePicker),
      ("colorWell", colorWell),
      ("sourceList", outlineView),
    ]
    let missingOrZero = measuredControls.compactMap { name, view -> String? in
      guard let view else { return "\(name)=nil" }
      let f = view.frame
      if f.width <= 0 || f.height <= 0 {
        return "\(name)=\(Int(f.width))x\(Int(f.height))"
      }
      return nil
    }
    var glassBezelOK = true
    if #available(macOS 26.0, *), let glassBtn {
      glassBezelOK = (glassBtn.bezelStyle == .glass)
    }
    record(
      "controls.presenceAndMeasurement",
      passed: missingOrZero.isEmpty && glassBezelOK && outlineView?.style == .sourceList,
      detail: "missingOrZero=\(missingOrZero) glassBezelOK=\(glassBezelOK) outlineStyle=\(outlineView?.style.rawValue ?? -1)"
    )

    // 2. WindowToolbar presence, style, title/subtitle, and live items.
    let toolbar = window.toolbar
    let toolbarItemIds = toolbar?.items.map(\.itemIdentifier.rawValue) ?? []
    let toolbarSearchItem = toolbar?.items.compactMap { $0 as? NSSearchToolbarItem }.first
    let toolbarSegmented = toolbar?.items.compactMap { $0.view as? NSSegmentedControl }.first
    let toolbarComposeItem = toolbar?.items.first { $0.itemIdentifier.rawValue == "NitroToolbarItem.tb-compose" }
    let toolbarMenuItem = toolbar?.items.compactMap { $0 as? NSMenuToolbarItem }.first
    let toolbarTitleOK = window.title == "Controls Test" && window.subtitle == "Native AppKit" && window.toolbarStyle == .unified
    record(
      "controls.toolbarMountAndChrome",
      passed: toolbar != nil && toolbarTitleOK && toolbarSearchItem != nil && toolbarSegmented != nil && toolbarComposeItem != nil && toolbarMenuItem != nil,
      detail: "title='\(window.title)' subtitle='\(window.subtitle)' style=\(window.toolbarStyle.rawValue) items=\(toolbarItemIds)"
    )

    // 3. Real native events (accept mode).
    if let pushBtn { pushBtn.performClick(nil) }
    if let toggleBtn { toggleBtn.performClick(nil) }
    if let segmented {
      segmented.selectedSegment = 1
      triggerControlAction(segmented)
    }
    if let switchCtrl { switchCtrl.performClick(nil) }
    if let checkboxBtn { checkboxBtn.performClick(nil) }
    if let radioStandard { radioStandard.performClick(nil) }
    if let slider {
      slider.doubleValue = 75
      triggerControlAction(slider)
    }
    if let stepper {
      stepper.doubleValue = 6
      triggerControlAction(stepper)
    }
    if let popUp, popUp.numberOfItems > 1 {
      popUp.selectItem(at: 1)
      triggerControlAction(popUp)
    }
    if let comboBox {
      comboBox.stringValue = "Notes"
      NotificationCenter.default.post(name: NSControl.textDidChangeNotification, object: comboBox)
    }
    if let searchField {
      searchField.stringValue = "alpha"
      NotificationCenter.default.post(name: NSControl.textDidChangeNotification, object: searchField)
    }
    if let datePicker {
      datePicker.dateValue = Date(timeIntervalSince1970: 1_780_000_000)
      triggerControlAction(datePicker)
    }
    if let colorWell {
      colorWell.color = NSColor(srgbRed: 1, green: 0, blue: 0, alpha: 1)
      triggerControlAction(colorWell)
    }
    if let outlineView {
      // Select row for "Flagged" (row 2: 0=Mailboxes header, 1=Inbox, 2=Flagged).
      outlineView.selectRowIndexes(IndexSet(integer: 2), byExtendingSelection: false)
    }
    if let toolbarComposeItem, let action = toolbarComposeItem.action {
      _ = NSApp.sendAction(action, to: toolbarComposeItem.target, from: toolbarComposeItem)
    }
    if let toolbarSegmented {
      toolbarSegmented.selectedSegment = 1
      triggerControlAction(toolbarSegmented)
    }
    if let toolbarSearchItem {
      toolbarSearchItem.searchField.stringValue = "hello"
      NotificationCenter.default.post(
        name: NSControl.textDidChangeNotification,
        object: toolbarSearchItem.searchField
      )
    }
    if let toolbarMenuItem, toolbarMenuItem.menu.items.count > 1 {
      toolbarMenuItem.menu.performActionForItem(at: 1)
    }

    await sleepMs(160)
    contentView.layoutSubtreeIfNeeded()
    let acceptSnap = evalJSON("globalThis.__nitroControlsBridge.getSnapshot()")
    let acceptOK =
      (acceptSnap?["buttonPresses"] as? Int) == 1
      && (acceptSnap?["togglePressed"] as? Bool) == true
      && (acceptSnap?["segmentIndex"] as? Int) == 1
      && (acceptSnap?["switchOn"] as? Bool) == true
      && (acceptSnap?["checkboxChecked"] as? Bool) == true
      && (acceptSnap?["radioId"] as? String) == "standard"
      && abs((acceptSnap?["sliderValue"] as? Double ?? 0) - 75) < 0.5
      && (acceptSnap?["stepperValue"] as? Int) == 6
      && (acceptSnap?["popupId"] as? String) == "archive"
      && (acceptSnap?["comboValue"] as? String) == "Notes"
      && (acceptSnap?["searchValue"] as? String) == "alpha"
      && abs((acceptSnap?["dateMs"] as? Double ?? 0) - 1_780_000_000_000) < 2000
      && (acceptSnap?["colorRgba"] as? Int) == 0xff0000ff
      && (acceptSnap?["sourceSelectedId"] as? String) == "sl-flagged"
      && ((acceptSnap?["toolbarPresses"] as? [String])?.contains("tb-compose") == true)
      && (acceptSnap?["toolbarSegmentIndex"] as? Int) == 1
      && (acceptSnap?["toolbarSearch"] as? String) == "hello"
      && (acceptSnap?["toolbarMenuId"] as? String) == "archive"
    record(
      "controls.realEventsAccept",
      passed: acceptOK,
      detail: "snapshot=\(String(describing: acceptSnap))"
    )

    // 4. SourceList context menu check.
    var ctxOK = false
    if let outlineView {
      let rowRect = outlineView.rect(ofRow: 2)
      let rowWinPt = outlineView.convert(NSPoint(x: rowRect.midX, y: rowRect.midY), to: nil)
      let ts = ProcessInfo.processInfo.systemUptime
      if let rightEv = NSEvent.mouseEvent(
        with: .rightMouseDown,
        location: rowWinPt,
        modifierFlags: [],
        timestamp: ts,
        windowNumber: window.windowNumber,
        context: nil,
        eventNumber: 901,
        clickCount: 1,
        pressure: 1
      ),
      let menu = outlineView.menu(for: rightEv),
      !menu.items.isEmpty {
        menu.performActionForItem(at: 0)
        await sleepMs(80)
        let afterCtx = evalJSON("globalThis.__nitroControlsBridge.getSnapshot()")
        ctxOK = (afterCtx?["sourceContextEvent"] as? String) == "sl-flagged:ctx-open"
      }
    }
    record("controls.sourceListContextMenu", passed: ctxOK, detail: "ctxOK=\(ctxOK)")

    // 5. Controlled rejection snap-back WITHOUT flicker on every stateful control + SourceList + Toolbar.
    _ = evalJS("globalThis.__nitroControlsBridge.setRejectMode(true); 'ok'")
    await sleepMs(80)

    let beforeReject = evalJSON("globalThis.__nitroControlsBridge.getSnapshot()")
    if let toggleBtn { toggleBtn.performClick(nil) }
    let toggleSnapped = toggleBtn?.state == .on

    if let segmented {
      segmented.selectedSegment = 2
      triggerControlAction(segmented)
    }
    let segSnapped = segmented?.selectedSegment == 1

    if let switchCtrl { switchCtrl.performClick(nil) }
    let switchSnapped = switchCtrl?.state == .on

    if let checkboxBtn { checkboxBtn.performClick(nil) }
    let checkSnapped = checkboxBtn?.state == .on

    if let radioRelaxed { radioRelaxed.performClick(nil) }
    let radioSnapped = (radioStandard?.state == .on) && (radioRelaxed?.state == .off)

    if let slider {
      slider.doubleValue = 10
      triggerControlAction(slider)
    }
    let sliderSnapped = abs((slider?.doubleValue ?? 0) - 75) < 0.5

    if let stepper {
      stepper.doubleValue = 12
      triggerControlAction(stepper)
    }
    let stepperSnapped = abs((stepper?.doubleValue ?? 0) - 6) < 0.5

    if let popUp, popUp.numberOfItems > 0 {
      popUp.selectItem(at: 0)
      triggerControlAction(popUp)
    }
    let popUpSnapped = (popUp?.selectedItem?.representedObject as? String) == "archive"

    if let comboBox {
      comboBox.stringValue = "RejectedValue"
      NotificationCenter.default.post(name: NSControl.textDidChangeNotification, object: comboBox)
    }
    let comboSnapped = comboBox?.stringValue == "Notes"

    if let searchField {
      searchField.stringValue = "rejected-query"
      NotificationCenter.default.post(name: NSControl.textDidChangeNotification, object: searchField)
    }
    let searchSnapped = searchField?.stringValue == "alpha"

    if let datePicker {
      datePicker.dateValue = Date(timeIntervalSince1970: 1_600_000_000)
      triggerControlAction(datePicker)
    }
    let dateSnapped = abs((datePicker?.dateValue.timeIntervalSince1970 ?? 0) - 1_780_000_000) < 2

    if let colorWell {
      colorWell.color = NSColor(srgbRed: 0, green: 1, blue: 0, alpha: 1)
      triggerControlAction(colorWell)
    }
    let colorSnapped = colorWell?.color.rgba == 0xff0000ff

    if let outlineView {
      outlineView.selectRowIndexes(IndexSet(integer: 1), byExtendingSelection: false)
    }
    let sourceSnapped = outlineView?.selectedRow == 2

    if let toolbarSegmented {
      toolbarSegmented.selectedSegment = 0
      triggerControlAction(toolbarSegmented)
    }
    let tbSegSnapped = toolbarSegmented?.selectedSegment == 1

    if let toolbarSearchItem {
      toolbarSearchItem.searchField.stringValue = "nope"
      NotificationCenter.default.post(
        name: NSControl.textDidChangeNotification,
        object: toolbarSearchItem.searchField
      )
    }
    let tbSearchSnapped = toolbarSearchItem?.searchField.stringValue == "hello"

    await sleepMs(100)
    let afterReject = evalJSON("globalThis.__nitroControlsBridge.getSnapshot()")
    let proposedCountsIncremented =
      ((afterReject?["toggleProposedCount"] as? Int) ?? 0) > ((beforeReject?["toggleProposedCount"] as? Int) ?? 0)
      && ((afterReject?["segmentProposedCount"] as? Int) ?? 0) > ((beforeReject?["segmentProposedCount"] as? Int) ?? 0)
      && ((afterReject?["switchProposedCount"] as? Int) ?? 0) > ((beforeReject?["switchProposedCount"] as? Int) ?? 0)
      && ((afterReject?["checkboxProposedCount"] as? Int) ?? 0) > ((beforeReject?["checkboxProposedCount"] as? Int) ?? 0)
      && ((afterReject?["radioProposedCount"] as? Int) ?? 0) > ((beforeReject?["radioProposedCount"] as? Int) ?? 0)
      && ((afterReject?["sliderProposedCount"] as? Int) ?? 0) > ((beforeReject?["sliderProposedCount"] as? Int) ?? 0)
      && ((afterReject?["stepperProposedCount"] as? Int) ?? 0) > ((beforeReject?["stepperProposedCount"] as? Int) ?? 0)
      && ((afterReject?["popupProposedCount"] as? Int) ?? 0) > ((beforeReject?["popupProposedCount"] as? Int) ?? 0)
      && ((afterReject?["comboProposedCount"] as? Int) ?? 0) > ((beforeReject?["comboProposedCount"] as? Int) ?? 0)
      && ((afterReject?["searchProposedCount"] as? Int) ?? 0) > ((beforeReject?["searchProposedCount"] as? Int) ?? 0)
      && ((afterReject?["dateProposedCount"] as? Int) ?? 0) > ((beforeReject?["dateProposedCount"] as? Int) ?? 0)
      && ((afterReject?["colorProposedCount"] as? Int) ?? 0) > ((beforeReject?["colorProposedCount"] as? Int) ?? 0)
      && ((afterReject?["sourceProposedCount"] as? Int) ?? 0) > ((beforeReject?["sourceProposedCount"] as? Int) ?? 0)
      && ((afterReject?["toolbarSegmentProposedCount"] as? Int) ?? 0) > ((beforeReject?["toolbarSegmentProposedCount"] as? Int) ?? 0)
      && ((afterReject?["toolbarSearchProposedCount"] as? Int) ?? 0) > ((beforeReject?["toolbarSearchProposedCount"] as? Int) ?? 0)

    let allSnapped = toggleSnapped && segSnapped && switchSnapped && checkSnapped && radioSnapped
      && sliderSnapped && stepperSnapped && popUpSnapped && comboSnapped && searchSnapped
      && dateSnapped && colorSnapped && sourceSnapped && tbSegSnapped && tbSearchSnapped
    record(
      "controls.controlledRejectionSnapBack",
      passed: allSnapped && proposedCountsIncremented,
      detail: "toggle=\(toggleSnapped) seg=\(segSnapped) sw=\(switchSnapped) chk=\(checkSnapped) rad=\(radioSnapped) sld=\(sliderSnapped) stp=\(stepperSnapped) pop=\(popUpSnapped) cmb=\(comboSnapped) srch=\(searchSnapped) dt=\(dateSnapped) clr=\(colorSnapped) sl=\(sourceSnapped) tbSeg=\(tbSegSnapped) tbSrch=\(tbSearchSnapped) proposedInc=\(proposedCountsIncremented)"
    )

    captureScreenshot(of: contentView, to: "/tmp/nitro-macos-controls.png")

    return [
      ("pushBtn", WeakRef(pushBtn)),
      ("segmented", WeakRef(segmented)),
      ("switch", WeakRef(switchCtrl)),
      ("slider", WeakRef(slider)),
      ("sourceListHost", WeakRef(outlineView?.enclosingScrollView?.superview)),
      ("toolbar", WeakRef(toolbar)),
    ]
  }

  // MARK: - NavigationSplit

  func runNavigationSplitChecks(window: NSWindow, contentView: NSView) async {
    window.setContentSize(NSSize(width: 900, height: 600))
    guard await clickTab("Tab:Split", in: window, contentView: contentView) else { return }
    await sleepMs(260)

    // The gallery's split sits below the tab chips, not under the titlebar, so its toolbar must not track the
    // sidebar divider: AppKit would draw a titlebar background over the top of its columns.
    let toolbarIds = window.toolbar?.items.map(\.itemIdentifier) ?? []
    let splitOwnsToolbar = window.toolbar?.identifier.hasPrefix("NitroNavigationSplitToolbar") ?? false
    record(
      "split.nestedToolbarSkipsTrackingSeparator",
      passed: splitOwnsToolbar && !toolbarIds.contains(.sidebarTrackingSeparator),
      detail: "toolbar=\(window.toolbar?.identifier ?? "none") items=\(toolbarIds.map(\.rawValue))"
    )
    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()

    let initial = NitroSplitDiagnostics.inspect(in: contentView).first
    let initialWidthOK = abs((initial?.sidebarWidth ?? 0) - 210) < 12
    record(
      "split.mountAndSidebarItem",
      passed: (initial?.isSidebarItem == true)
        && (initial?.isCollapsed == false)
        && (initial?.sidebarCollapsed == false)
        && initialWidthOK
        && (initial?.contentWidth ?? 0) >= 320,
      detail: "initial=\(String(describing: initial))"
    )

    // Divider resize clamped within [minimumSidebarWidth, maximumSidebarWidth].
    _ = NitroSplitDiagnostics.setSidebarDividerPosition(265, in: contentView)
    await sleepMs(100)
    let afterResize = NitroSplitDiagnostics.inspect(in: contentView).first
    _ = NitroSplitDiagnostics.setSidebarDividerPosition(420, in: contentView)
    await sleepMs(100)
    let afterClampMax = NitroSplitDiagnostics.inspect(in: contentView).first
    _ = NitroSplitDiagnostics.setSidebarDividerPosition(120, in: contentView)
    await sleepMs(100)
    let afterClampMin = NitroSplitDiagnostics.inspect(in: contentView).first
    record(
      "split.resizeAndWidthBounds",
      passed: abs((afterResize?.sidebarWidth ?? 0) - 265) < 12
        && abs((afterClampMax?.sidebarWidth ?? 0) - 300) < 7
        && abs((afterClampMin?.sidebarWidth ?? 0) - 160) < 7
        && afterClampMin?.sidebarCollapsed == false,
      detail: "afterResize=\(afterResize?.sidebarWidth ?? -1) afterClampMax=\(afterClampMax?.sidebarWidth ?? -1) afterClampMin=\(afterClampMin?.sidebarWidth ?? -1) collapsed=\(afterClampMin?.sidebarCollapsed ?? true)"
    )

    // Hide / show sidebar & displayMode events.
    _ = evalJS("globalThis.__nitroSplitBridge.hideSidebar(); 'ok'")
    await sleepMs(140)
    let hiddenDiag = NitroSplitDiagnostics.inspect(in: contentView).first
    _ = evalJS("globalThis.__nitroSplitBridge.showSidebar(); 'ok'")
    await sleepMs(140)
    let shownDiag = NitroSplitDiagnostics.inspect(in: contentView).first
    let splitSnapAfterToggle = evalJSON("globalThis.__nitroSplitBridge.getSnapshot()")
    let modeEvents = (splitSnapAfterToggle?["displayModeEvents"] as? [String]) ?? []
    record(
      "split.sidebarToggleAndDisplayModeEvents",
      passed: (hiddenDiag?.sidebarCollapsed == true)
        && (hiddenDiag?.displayMode == "detailOnly")
        && (shownDiag?.sidebarCollapsed == false)
        && (shownDiag?.displayMode == "sidebarBesideDetail")
        && modeEvents.contains("detailOnly")
        && modeEvents.contains("sidebarBesideDetail"),
      detail: "hidden=\(String(describing: hiddenDiag?.displayMode)) shown=\(String(describing: shownDiag?.displayMode)) events=\(modeEvents)"
    )

    // Inspector column show / hide.
    _ = evalJS("globalThis.__nitroSplitBridge.showInspector(); 'ok'")
    await sleepMs(180)
    contentView.layoutSubtreeIfNeeded()
    let inspShown = NitroSplitDiagnostics.inspect(in: contentView).first
    let sawInspectorText = findText(in: contentView, prefix: "Inspector Panel") != nil
    _ = evalJS("globalThis.__nitroSplitBridge.hideInspector(); 'ok'")
    await sleepMs(160)
    let inspHidden = NitroSplitDiagnostics.inspect(in: contentView).first
    record(
      "split.inspectorColumn",
      passed: (inspShown?.inspectorVisible == true)
        && abs((inspShown?.inspectorWidth ?? 0) - 220) < 2
        && sawInspectorText
        && (inspHidden?.inspectorVisible == false),
      detail: "shownW=\(inspShown?.inspectorWidth ?? -1) text=\(sawInspectorText) hiddenVis=\(inspHidden?.inspectorVisible ?? true)"
    )

    // Push SubDetail, test beforeRemove + restoreScreens() on Cmd+[, then allow pop.
    _ = evalJS("globalThis.__nitroSplitBridge.pushSubDetail('Nested'); 'ok'")
    await sleepMs(160)
    let subShown = findText(in: contentView, prefix: "SubDetail: Nested") != nil
    _ = evalJS("globalThis.__nitroSplitBridge.setBlockPop(true); 'ok'")
    await sleepMs(60)
    sendKeyDown(in: window, characters: "[", keyCode: 33, modifiers: [.command])
    await sleepMs(160)
    let restoredAfterBlocked = findText(in: contentView, prefix: "SubDetail: Nested") != nil
    let blockedSnap = evalJSON("globalThis.__nitroSplitBridge.getSnapshot()")
    let blockedCount = (blockedSnap?["blockedPopCount"] as? Int) ?? 0
    _ = evalJS("globalThis.__nitroSplitBridge.setBlockPop(false); 'ok'")
    await sleepMs(60)
    sendKeyDown(in: window, characters: "[", keyCode: 33, modifiers: [.command])
    await sleepMs(160)
    let poppedToDetail = findText(in: contentView, prefix: "Detail: overview") != nil
    record(
      "split.pushPopAndRestoreScreens",
      passed: subShown && restoredAfterBlocked && blockedCount >= 1 && poppedToDetail,
      detail: "subShown=\(subShown) restored=\(restoredAfterBlocked) blockedCount=\(blockedCount) popped=\(poppedToDetail)"
    )

    // Narrow window -> auto collapsed state -> widen -> expanded back.
    window.setContentSize(NSSize(width: 420, height: 520))
    await sleepMs(180)
    contentView.layoutSubtreeIfNeeded()
    let narrowDiag = NitroSplitDiagnostics.inspect(in: contentView).first
    window.setContentSize(NSSize(width: 900, height: 600))
    await sleepMs(180)
    contentView.layoutSubtreeIfNeeded()
    let wideDiag = NitroSplitDiagnostics.inspect(in: contentView).first
    record(
      "split.narrowCollapseAndExpand",
      passed: (narrowDiag?.isCollapsed == true) && (wideDiag?.isCollapsed == false),
      detail: "narrowCollapsed=\(narrowDiag?.isCollapsed ?? false) wideCollapsed=\(wideDiag?.isCollapsed ?? true)"
    )

    captureScreenshot(of: contentView, to: "/tmp/nitro-macos-split.png")

    // Unmount split and verify NSSplitViewController deallocates cleanly.
    let splitViewWeak = WeakRef(allSubviews(in: contentView).first { $0 is NSSplitView })
    _ = evalJS("globalThis.__nitroSplitBridge.setMounted(false); 'ok'")
    for _ in 0 ..< 8 {
      await sleepMs(60)
      _ = evalJS("if (typeof gc === 'function') gc(); 'ok'")
    }
    window.setContentSize(NSSize(width: 760, height: 560))
    record(
      "split.unmountAndLeakFree",
      passed: splitViewWeak.value == nil,
      detail: "splitViewReleased=\(splitViewWeak.value == nil)"
    )
  }
}
