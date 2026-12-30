import AppKit
import Foundation
import NitroDesktop

/// Control and interaction regression checks, run with the desktop API checks on the reloaded runtime.
extension SelfTestRunner {
  func runControlFixChecks() async {
    guard evalJS("String(globalThis.__nitroControlFixBridge !== undefined)") == "true" else {
      record("controlFixes.bridge", passed: false, detail: "control fixture bridge not installed")
      return
    }
    _ = controlFixBridge("openControlFixesWindow()")
    if let window = await controlFixWait({ NSApp.windows.first { $0.title == "Control Fixes" && $0.isVisible } }),
       let contentView = window.contentView,
       await controlFixWait({ self.allSubviews(in: contentView).contains { $0 is NSOutlineView } ? true : nil }) != nil {
      window.makeKeyAndOrderFront(nil)
      await sleepMs(80)
      // First, before anything re-renders the fixture and updates the toolbar items.
      runToolbarMenuNavigationalCheck(window: window)
      await runControlClickCheck(window: window, contentView: contentView)
      await runTapCardControlClickCheck(window: window, contentView: contentView)
      await runComboBoxSubmitCheck(window: window, contentView: contentView)
      await runSelectAnyDeselectCheck(window: window, contentView: contentView)
      await runDisabledSourceListMenuCheck(window: window, contentView: contentView)
    } else {
      record("controlFixes.window", passed: false, detail: "Control Fixes window or its controls missing")
    }
    _ = controlFixBridge("closeControlFixesWindow()")
    await sleepMs(60)
    await runNavigatorToolbarReturnsCheck()
    await runAccessibilityFixtureChecks()
  }

  private func controlFixBridge(_ call: String) -> String? {
    return evalJS("globalThis.__nitroControlFixBridge.\(call)")
  }

  private func controlFixReports() -> [String: Any] {
    guard let raw = controlFixBridge("getControlFixReports()"), let data = raw.data(using: .utf8) else { return [:] }
    return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
  }

  private func controlFixWait<T>(_ probe: () -> T?) async -> T? {
    for _ in 0 ..< 80 {
      if let value = probe() {
        return value
      }
      await sleepMs(25)
    }
    return nil
  }

  private func controlFixMouseEvent(
    _ type: NSEvent.EventType,
    at point: NSPoint,
    in window: NSWindow,
    modifiers: NSEvent.ModifierFlags = []
  ) -> NSEvent? {
    return NSEvent.mouseEvent(
      with: type, location: point, modifierFlags: modifiers, timestamp: ProcessInfo.processInfo.systemUptime,
      windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1,
      pressure: type == .leftMouseUp ? 0 : 1
    )
  }

  /// A Control-click on a view with `onSecondaryClick` is a secondary click, and doesn't also focus the view;
  /// a plain click there still does.
  private func runControlClickCheck(window: NSWindow, contentView: NSView) async {
    let name = "desktopApi.interaction.controlClickIsSecondary"
    guard let card = findViewContainingText(in: contentView, exact: "Control-click target"),
          let overlay = DesktopDiagnostics.findInteractionView(in: card) else {
      record(name, passed: false, detail: "interaction card missing")
      return
    }
    _ = window.makeFirstResponder(nil)
    let focusedBefore = window.firstResponder === overlay
    // A point in the card's padding, where no child covers the interaction view.
    let point = card.convert(NSPoint(x: card.bounds.maxX - 4, y: card.bounds.midY), to: nil)
    // `hitTest` takes a point in the receiver's superview, so ask the frame view that holds the content view.
    let hitsOverlay = contentView.superview.map { $0.hitTest($0.convert(point, from: nil)) === overlay } ?? false

    for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
      // Posted to the queue, as real clicks are, so `NSApp.currentEvent` is the click while it is handled.
      if let event = controlFixMouseEvent(type, at: point, in: window, modifiers: .control) {
        NSApp.postEvent(event, atStart: false)
      }
    }
    await sleepMs(80)
    let afterControlClick = controlFixReports()
    let focusedByControlClick = window.firstResponder === overlay

    for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
      if let event = controlFixMouseEvent(type, at: point, in: window) {
        NSApp.postEvent(event, atStart: false)
      }
    }
    await sleepMs(80)
    let afterClick = controlFixReports()
    let focusedByClick = window.firstResponder === overlay
    _ = window.makeFirstResponder(nil)

    let secondary = afterControlClick["secondaryClicks"] as? [String] ?? []
    let secondaryAfterClick = afterClick["secondaryClicks"] as? [String] ?? []
    record(
      name,
      passed: hitsOverlay && !focusedBefore && secondary == ["right+control"] && !focusedByControlClick
        && secondaryAfterClick == secondary && focusedByClick,
      detail: "hitsOverlay=\(hitsOverlay) focusedBefore=\(focusedBefore) focusChanges=\(afterClick["focusChanges"] ?? []) secondary=\(secondary) focusedByControlClick=\(focusedByControlClick) secondaryAfterClick=\(secondaryAfterClick) focusedByClick=\(focusedByClick)"
    )
  }

  /// Posts a click at `point`, as real clicks arrive, and waits for it to be handled.
  private func postControlFixClick(at point: NSPoint, in window: NSWindow, modifiers: NSEvent.ModifierFlags = []) async {
    for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
      if let event = controlFixMouseEvent(type, at: point, in: window, modifiers: modifiers) {
        NSApp.postEvent(event, atStart: false)
      }
    }
    await sleepMs(100)
  }

  /// A Control-click on a view with `onSecondaryClick` fires no tap gesture, the view's own or a pressable child's,
  /// and a focus the secondary-click handler asks for still happens.
  private func runTapCardControlClickCheck(window: NSWindow, contentView: NSView) async {
    let name = "desktopApi.interaction.controlClickFiresNoTap"
    guard let child = findViewContainingText(in: contentView, exact: "Tap child"), let card = child.superview else {
      record(name, passed: false, detail: "tap card missing")
      return
    }
    _ = window.makeFirstResponder(nil)
    let cardPoint = card.convert(NSPoint(x: card.bounds.maxX - 4, y: card.bounds.midY), to: nil)
    let childPoint = child.convert(NSPoint(x: child.bounds.midX, y: child.bounds.midY), to: nil)
    await postControlFixClick(at: cardPoint, in: window, modifiers: .control)
    let afterCard = controlFixReports()
    await postControlFixClick(at: childPoint, in: window, modifiers: .control)
    let afterChild = controlFixReports()
    await postControlFixClick(at: childPoint, in: window)
    let afterClick = controlFixReports()
    _ = window.makeFirstResponder(nil)

    let tapsAfterCard = afterCard["taps"] as? [String] ?? []
    let tapsAfterChild = afterChild["taps"] as? [String] ?? []
    let tapsAfterClick = afterClick["taps"] as? [String] ?? []
    let secondaryAfterChild = afterChild["tapCardSecondaryClicks"] as? Int ?? -1
    let focusedByHandler = afterCard["tapCardFocused"] as? Bool ?? false
    record(
      name,
      passed: tapsAfterCard.isEmpty && tapsAfterChild.isEmpty && secondaryAfterChild == 2 && focusedByHandler
        && tapsAfterClick == ["child"],
      detail: "tapsAfterCard=\(tapsAfterCard) tapsAfterChild=\(tapsAfterChild) secondary=\(secondaryAfterChild) focusedByHandler=\(focusedByHandler) tapsAfterClick=\(tapsAfterClick)"
    )
  }

  /// Return in a ComboBox reports one submit.
  private func runComboBoxSubmitCheck(window: NSWindow, contentView: NSView) async {
    let name = "desktopApi.comboBox.submitsOncePerReturn"
    guard let combo = allSubviews(in: contentView).compactMap({ $0 as? NSComboBox }).first,
          window.makeFirstResponder(combo),
          let editor = combo.currentEditor() as? NSTextView else {
      record(name, passed: false, detail: "combo box or its field editor missing")
      return
    }
    editor.insertText("kiwi", replacementRange: NSRange(location: 0, length: combo.stringValue.utf16.count))
    await sleepMs(80)
    sendKeyDown(in: window, characters: "\r", keyCode: 36)
    await sleepMs(120)
    let submits = controlFixReports()["comboSubmits"] as? [String] ?? []
    _ = window.makeFirstResponder(nil)
    await sleepMs(60)
    record(name, passed: submits == ["kiwi"], detail: "submitsAfterReturn=\(submits)")
  }

  /// Clicking segments of a `selectAny` control toggles them, including the last selected one.
  private func runSelectAnyDeselectCheck(window: NSWindow, contentView: NSView) async {
    let name = "desktopApi.segmentedControl.selectAnyToggles"
    guard let control = allSubviews(in: contentView).compactMap({ $0 as? NSSegmentedControl })
      .first(where: { $0.trackingMode == .selectAny }) else {
      record(name, passed: false, detail: "selectAny control missing")
      return
    }
    let initial = (0 ..< control.segmentCount).filter { control.isSelected(forSegment: $0) }
    // The fixture gives each segment a fixed width; the segments sit centered in the control.
    let widths = (0 ..< control.segmentCount).map { control.width(forSegment: $0) }
    let inset = (control.bounds.width - widths.reduce(0, +)) / 2
    var states: [[Int]] = []
    // Segment 1 starts selected: deselect it, then select 0, add 2, and drop 0.
    for segment in [1, 0, 2, 0] {
      let x = inset + widths[..<segment].reduce(0, +) + widths[segment] / 2
      let point = control.convert(NSPoint(x: x, y: control.bounds.midY), to: nil)
      if let up = controlFixMouseEvent(.leftMouseUp, at: point, in: window),
         let down = controlFixMouseEvent(.leftMouseDown, at: point, in: window) {
        // The control tracks the click until mouse up, which it reads from the queue.
        NSApp.postEvent(up, atStart: false)
        window.sendEvent(down)
      }
      await sleepMs(100)
      states.append((0 ..< control.segmentCount).filter { control.isSelected(forSegment: $0) })
    }
    let reported = (controlFixReports()["selectedIndices"] as? [[Int]]) ?? []
    let expected = [[Int](), [0], [0, 2], [2]]
    record(
      name,
      passed: initial == [1] && reported == expected && states == expected,
      detail: "initial=\(initial) reported=\(reported) shown=\(states) width=\(control.bounds.width) segments=\(widths)"
    )
  }

  /// A disabled SourceList shows no context menu.
  private func runDisabledSourceListMenuCheck(window: NSWindow, contentView: NSView) async {
    let name = "desktopApi.sourceList.disabledShowsNoContextMenu"
    guard let outline = allSubviews(in: contentView).compactMap({ $0 as? NSOutlineView }).first,
          outline.numberOfRows >= 2 else {
      record(name, passed: false, detail: "source list missing")
      return
    }
    let rowRect = outline.rect(ofRow: 1)
    let point = outline.convert(NSPoint(x: rowRect.midX, y: rowRect.midY), to: nil)
    guard let event = controlFixMouseEvent(.rightMouseDown, at: point, in: window) else {
      record(name, passed: false, detail: "couldn't make the right-click event")
      return
    }
    let provided = outline.menu(for: event) != nil
    let menus = MenuTrackingCanceller()
    window.sendEvent(event)
    menus.stop()
    let opened = menus.opened
    await sleepMs(60)
    let actions = controlFixReports()["contextMenuActions"] as? [String] ?? []
    record(
      name,
      passed: !provided && opened.isEmpty && actions.isEmpty,
      detail: "menuForEvent=\(provided) opened=\(opened) actions=\(actions)"
    )
  }

  /// A toolbar `menu` item with `navigational: true` is navigational from the start, not only after an update.
  private func runToolbarMenuNavigationalCheck(window: NSWindow) {
    let item = window.toolbar?.items.first { $0.itemIdentifier.rawValue == "NitroToolbarItem.more" }
    record(
      "desktopApi.toolbar.menuItemNavigationalOnCreate",
      passed: item is NSMenuToolbarItem && item?.isNavigational == true,
      detail: "item=\(item.map { String(describing: type(of: $0)) } ?? "nil") navigational=\(item?.isNavigational ?? false)"
    )
  }

  /// A navigator's toolbar comes back when a WindowToolbar in its window unmounts.
  private func runNavigatorToolbarReturnsCheck() async {
    let name = "desktopApi.toolbar.navigatorToolbarReturnsAfterWindowToolbar"
    _ = controlFixBridge("openNavigatorToolbarWindow()")
    let isFixtureWindow = { (window: NSWindow) in
      window.isVisible && (window.title == "Navigator Toolbar" || window.title == "Navigator Home")
    }
    guard let window = await controlFixWait({ NSApp.windows.first(where: isFixtureWindow) }),
          let navigatorToolbar = await controlFixWait({ window.toolbar }) else {
      record(name, passed: false, detail: "navigator window or its toolbar missing")
      _ = controlFixBridge("closeNavigatorToolbarWindow()")
      return
    }
    let hasCompose = { window.toolbar?.items.contains { $0.itemIdentifier.rawValue == "NitroToolbarItem.compose" } == true }
    _ = await controlFixWait({ self.controlFixBridge("setNavigatorWindowToolbarMounted(true)") == "true" ? true : nil })
    let replaced = await controlFixWait({ hasCompose() ? true : nil }) == true
    _ = controlFixBridge("setNavigatorWindowToolbarMounted(false)")
    let restored = await controlFixWait({ window.toolbar === navigatorToolbar ? true : nil }) == true
    let titleWhileRestored = window.title
    // Once the navigator goes, the window gets back the title it had before any toolbar.
    _ = controlFixBridge("setNavigatorMounted(false)")
    let released = await controlFixWait({ window.toolbar == nil ? true : nil }) == true
    await sleepMs(60)
    record(
      name,
      passed: replaced && restored && titleWhileRestored == "Navigator Home" && released
        && window.title == "Navigator Toolbar",
      detail: "replaced=\(replaced) restored=\(restored) titleWhileRestored='\(titleWhileRestored)' released=\(released) titleAfter='\(window.title)'"
    )
    await runNavigatorToolbarWhileHiddenCheck(window: window)
    await runNavigatorLeavesUnderWindowToolbarCheck(window: window)
    await runTitleSetUnderNavigatorCheck(window: window)
    _ = controlFixBridge("closeNavigatorToolbarWindow()")
    await sleepMs(60)
  }

  private func hasNavigatorToolbar(_ window: NSWindow) -> Bool {
    return window.toolbar?.identifier.hasPrefix("NitroNavigationStackToolbar") == true
  }

  private func hasToolbarItem(_ window: NSWindow, _ id: String) -> Bool {
    return window.toolbar?.items.contains { $0.itemIdentifier.rawValue == "NitroToolbarItem.\(id)" } == true
  }

  /// A WindowToolbar that leaves while its window is hidden, as when it is minimized, still hands the window back to
  /// its navigator.
  private func runNavigatorToolbarWhileHiddenCheck(window: NSWindow) async {
    let name = "desktopApi.toolbar.navigatorToolbarReturnsWhileWindowHidden"
    _ = controlFixBridge("setNavigatorMounted(true)")
    let navigatorShown = await controlFixWait({ self.hasNavigatorToolbar(window) ? true : nil }) == true
    _ = controlFixBridge("setOuterToolbarMounted(true)")
    let replaced = await controlFixWait({ self.hasToolbarItem(window, "share") ? true : nil }) == true
    window.orderOut(nil)
    let hidden = !window.isVisible
    _ = controlFixBridge("setOuterToolbarMounted(false)")
    await sleepMs(200)
    window.orderFront(nil)
    let restored = await controlFixWait({ self.hasNavigatorToolbar(window) ? true : nil }) == true
    record(
      name,
      passed: navigatorShown && replaced && hidden && restored,
      detail: "navigatorShown=\(navigatorShown) replaced=\(replaced) hidden=\(hidden) restored=\(restored) toolbar=\(window.toolbar.map { $0.identifier } ?? "nil")"
    )
  }

  /// A navigator that leaves while a WindowToolbar is shown still gives the window its own title back once that
  /// toolbar leaves too.
  private func runNavigatorLeavesUnderWindowToolbarCheck(window: NSWindow) async {
    let name = "desktopApi.toolbar.titleRestoredWhenNavigatorLeftUnderWindowToolbar"
    let navigatorShown = await controlFixWait({ self.hasNavigatorToolbar(window) ? true : nil }) == true
    _ = controlFixBridge("setOuterToolbarMounted(true)")
    let replaced = await controlFixWait({ self.hasToolbarItem(window, "share") ? true : nil }) == true
    _ = controlFixBridge("setNavigatorMounted(false)")
    await sleepMs(150)
    _ = controlFixBridge("setOuterToolbarMounted(false)")
    let removed = await controlFixWait({ window.toolbar == nil ? true : nil }) == true
    await sleepMs(60)
    record(
      name,
      passed: navigatorShown && replaced && removed && window.title == "Navigator Toolbar",
      detail: "navigatorShown=\(navigatorShown) replaced=\(replaced) removed=\(removed) title='\(window.title)'"
    )
  }

  /// A title the app gives the window while a navigator is shown is the one the window has after the navigator leaves.
  private func runTitleSetUnderNavigatorCheck(window: NSWindow) async {
    let name = "desktopApi.toolbar.titleSetUnderNavigatorStays"
    _ = controlFixBridge("setNavigatorMounted(true)")
    let navigatorShown = await controlFixWait({ self.hasNavigatorToolbar(window) ? true : nil }) == true
    window.title = "Renamed Window"
    _ = controlFixBridge("setNavigatorMounted(false)")
    let removed = await controlFixWait({ window.toolbar == nil ? true : nil }) == true
    await sleepMs(60)
    record(
      name,
      passed: navigatorShown && removed && window.title == "Renamed Window",
      detail: "navigatorShown=\(navigatorShown) removed=\(removed) title='\(window.title)'"
    )
  }

  /// What accessibility clients see of disabled buttons, nested buttons, and text in a tappable container.
  private func runAccessibilityFixtureChecks() async {
    let name = "accessibility.buttonsDisabledNestedAndBounded"
    _ = controlFixBridge("openAccessibilityWindow()")
    guard let window = await controlFixWait({ NSApp.windows.first { $0.title == "Accessibility Fixtures" && $0.isVisible } }),
          let contentView = window.contentView,
          await controlFixWait({ self.accessibilityText("Tap Text", in: contentView) }) != nil else {
      record(name, passed: false, detail: "accessibility fixture window missing")
      _ = controlFixBridge("closeAccessibilityWindow()")
      return
    }
    await sleepMs(80)
    let disabled = findViewContainingText(in: contentView, exact: "Disabled Button")
    let insideDisabled = findViewContainingText(in: contentView, exact: "Inside Disabled")
    let transparent = findViewContainingText(in: contentView, exact: "Transparent Button")
    let card = findViewContainingText(in: contentView, exact: "Card Title")
    let delete = findViewContainingText(in: contentView, exact: "Delete")
    let disabledText = accessibilityText("Disabled Button", in: contentView)
    let cardTitle = accessibilityText("Card Title", in: contentView)
    let scrolled = accessibilityText("Scrolled Text", in: contentView)
    let tapText = accessibilityText("Tap Text", in: contentView)

    let describe = { (view: NSView?) -> String in
      guard let view else { return "missing" }
      return "\(view.isAccessibilityElement() ? "element" : "hidden"):\(view.accessibilityRole()?.rawValue ?? "nil"):\(view.isAccessibilityEnabled() ? "enabled" : "disabled"):\(view.accessibilityLabel() ?? "nil")"
    }
    // AXPress on a button that doesn't take clicks does nothing, as a click on it does nothing.
    let pressedDisabled = [disabled, insideDisabled, transparent].map { $0?.accessibilityPerformPress() ?? true }
    await sleepMs(60)
    let taps = controlFixReports()["taps"] as? [String] ?? []
    let results = [
      "disabled": describe(disabled),
      "disabledText": describe(disabledText),
      "insideDisabled": describe(insideDisabled),
      "transparent": describe(transparent),
      "card": describe(card),
      "cardTitle": describe(cardTitle),
      "delete": describe(delete),
      "scrolled": describe(scrolled),
      "tapText": describe(tapText),
    ]
    let expected = [
      "disabled": "element:AXButton:disabled:Disabled Button",
      "disabledText": "hidden:AXStaticText:enabled:Disabled Button",
      "insideDisabled": "element:AXButton:disabled:Inside Disabled",
      "transparent": "element:AXButton:disabled:Transparent Button",
      "card": "element:AXButton:enabled:Card Title",
      "cardTitle": "hidden:AXStaticText:enabled:Card Title",
      "delete": "element:AXButton:enabled:Delete",
      "scrolled": "element:AXStaticText:enabled:Scrolled Text",
      "tapText": "element:AXButton:enabled:Tap Text",
    ]
    let mismatches = expected.keys.sorted().filter { results[$0] != expected[$0] }.map { "\($0)=\(results[$0] ?? "nil")" }
    record(
      name,
      passed: mismatches.isEmpty && pressedDisabled == [false, false, false] && taps.isEmpty,
      detail: "mismatches=\(mismatches) pressedDisabled=\(pressedDisabled) taps=\(taps)"
    )
    _ = controlFixBridge("closeAccessibilityWindow()")
    await sleepMs(60)
  }

  /// The view showing `text`, found by its accessibility value whatever its role.
  private func accessibilityText(_ text: String, in root: NSView) -> NSView? {
    return allSubviews(in: root).first { ($0.accessibilityValue() as? String) == text && $0.subviews.isEmpty }
  }
}

/// Closes any menu as soon as its tracking starts, so a check that may open one never waits on it.
@MainActor
private final class MenuTrackingCanceller: NSObject {
  private(set) var opened: [String] = []

  override init() {
    super.init()
    NotificationCenter.default.addObserver(
      self, selector: #selector(menuDidBeginTracking(_:)), name: NSMenu.didBeginTrackingNotification, object: nil
    )
  }

  func stop() {
    NotificationCenter.default.removeObserver(self)
  }

  @objc private func menuDidBeginTracking(_ note: Notification) {
    guard let menu = note.object as? NSMenu else { return }
    opened.append(menu.title)
    menu.cancelTrackingWithoutAnimation()
  }
}
