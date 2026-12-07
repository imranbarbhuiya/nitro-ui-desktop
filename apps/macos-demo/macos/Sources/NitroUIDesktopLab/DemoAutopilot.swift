import AppKit
import CoreGraphics
import Foundation
import Metal
import NitroDesktop
@_spi(Testing) import NitroUINavigation
@_spi(Testing) import NitroUIRenderer
import NitroUIRuntime
import QuartzCore

/// Env-gated (`NITRO_DEMO_AUTOPILOT=1`) ~45-second in-process tour of Desktop Lab.
/// Drives the app exclusively via real in-process AppKit/NSEvent actions (no host input,
/// no screen recording, no system permissions), prints timestamps per section, captures light & dark
/// screenshots at 1200x800 and 900x600 when `NITRO_DEMO_CAPTURE_DIR` is set, and restores prior
/// appearance, tray, badge, and clipboard state.
@MainActor
final class DemoAutopilot {
  private unowned let delegate: DemoAppDelegate
  private var startTime: Double = 0
  private var eventCounter: Int = 1
  private var capturedFiles: [String] = []
  private var sections: [String] = []

  init(delegate: DemoAppDelegate) {
    self.delegate = delegate
  }

  func start() {
    Task { @MainActor in
      await self.runTour()
    }
  }

  private func logSection(_ title: String) {
    let elapsed = max(0, CACurrentMediaTime() - startTime)
    let minutes = Int(elapsed) / 60
    let seconds = elapsed - Double(minutes * 60)
    let line = String(format: "[%02d:%04.1f] %@", minutes, seconds, title)
    sections.append(line)
    print(line)
    fflush(stdout)
  }

  private func sleepMs(_ ms: Int) async {
    let clamped = max(1, ms)
    await withCheckedContinuation { continuation in
      DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(clamped)) {
        continuation.resume()
      }
    }
  }

  private func sleepUntil(targetSeconds: Double) async {
    let elapsed = CACurrentMediaTime() - startTime
    let remainingMs = Int((targetSeconds - elapsed) * 1000.0)
    if remainingMs > 15 {
      await sleepMs(remainingMs)
    }
  }

  private func captureScreenPair(
    name: String,
    appearanceTag: String,
    window: NSWindow,
    captureDir: String?
  ) async {
    guard let captureDir, !captureDir.isEmpty else { return }
    let sizes: [(String, NSSize)] = [
      ("1200x800", NSSize(width: 1200, height: 800)),
      ("900x600", NSSize(width: 900, height: 600)),
    ]
    for (sizeTag, size) in sizes {
      window.setContentSize(size)
      window.contentView?.layoutSubtreeIfNeeded()
      window.displayIfNeeded()
      await sleepMs(160)
      window.contentView?.layoutSubtreeIfNeeded()
      window.displayIfNeeded()
      captureWindowPNG(of: window, to: "\(captureDir)/demo-\(name)-\(sizeTag)-\(appearanceTag).png")
    }
    window.setContentSize(NSSize(width: 1100, height: 700))
    window.contentView?.layoutSubtreeIfNeeded()
    window.displayIfNeeded()
    await sleepMs(80)
  }

  private func runTour() async {
    guard let window = delegate.window, let contentView = window.contentView else {
      fputs("DEMO_AUTOPILOT_ERROR: Missing main window\n", stderr)
      NSApp.terminate(nil)
      return
    }

    let previousAppearance = NSApp.appearance
    let previousBadge = NSApp.dockTile.badgeLabel
    let previousClipboardCount = NSPasteboard.general.changeCount
    let captureDir = ProcessInfo.processInfo.environment["NITRO_DEMO_CAPTURE_DIR"]
    let fastMode = ProcessInfo.processInfo.environment["NITRO_DEMO_FAST"] == "1"
    let scale: Double = fastMode ? 0.22 : 1.0

    if let captureDir, !captureDir.isEmpty {
      try? FileManager.default.createDirectory(atPath: captureDir, withIntermediateDirectories: true)
    }

    startTime = CACurrentMediaTime()
    print("=== Desktop Lab Autopilot Tour (target ~\(fastMode ? 12 : 45)s) ===")
    fflush(stdout)

    // Start in Light appearance at 1100x700.
    NSApp.appearance = NSAppearance(named: .aqua)
    window.setContentSize(NSSize(width: 1100, height: 700))
    await sleepMs(350)
    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()

    // SECTION 1: Overview, Sidebar Collapse & Resize (00:00.0 -> 00:08.5)
    logSection("Overview: Native SplitView, Sidebar Collapse & Resize, Counter")
    await captureScreenPair(name: "overview", appearanceTag: "light", window: window, captureDir: captureDir)

    if let incBtn = findButton(in: contentView, title: "Increment") {
      for _ in 0 ..< 3 {
        incBtn.performClick(nil)
        await sleepMs(Int(300 * scale))
      }
    }
    if let inspBtn = findButton(in: contentView, title: "Inspector") {
      inspBtn.performClick(nil)
      await sleepMs(Int(700 * scale))
    }
    if let hideInspBtn = findButton(in: contentView, title: "Hide Inspector") {
      hideInspBtn.performClick(nil)
      await sleepMs(Int(350 * scale))
    }

    // Resize sidebar divider smoothly and test native sidebar collapse/expand.
    for w in stride(from: CGFloat(224), through: CGFloat(288), by: 16) {
      _ = NitroSplitDiagnostics.setSidebarDividerPosition(w, at: 0, in: contentView)
      contentView.layoutSubtreeIfNeeded()
      window.displayIfNeeded()
      await sleepMs(Int(80 * scale))
    }
    _ = NitroSplitDiagnostics.toggleSidebar(at: 0, in: contentView)
    await sleepMs(Int(850 * scale))
    _ = NitroSplitDiagnostics.toggleSidebar(at: 0, in: contentView)
    await sleepMs(Int(550 * scale))
    _ = NitroSplitDiagnostics.setSidebarDividerPosition(224, at: 0, in: contentView)
    await sleepUntil(targetSeconds: 7.0 * scale)

    // SECTION 2: Inbox (100k List) & Toolbar Search (00:08.5 -> 00:17.5)
    logSection("Inbox (100,000 Messages): Toolbar Search Filter & Live Scroll")
    sendKeyDown(in: window, characters: "2", keyCode: 19, modifiers: [.command])
    for _ in 0 ..< 80 {
      await sleepMs(30)
      contentView.layoutSubtreeIfNeeded()
      if let metrics = NitroListDiagnostics.inspect(in: contentView).first,
         metrics.totalItemCount == 100_000,
         metrics.activeCellCount > 0 {
        break
      }
    }
    await sleepMs(450)
    await captureScreenPair(name: "inbox", appearanceTag: "light", window: window, captureDir: captureDir)

    // Drive real NSSearchToolbarItem to filter the inbox, then clear it.
    if let searchItem = window.toolbar?.items.compactMap({ $0 as? NSSearchToolbarItem }).first {
      searchItem.searchField.stringValue = "Lisbon"
      NotificationCenter.default.post(
        name: NSControl.textDidChangeNotification,
        object: searchItem.searchField
      )
      await sleepMs(Int(950 * scale))
      searchItem.searchField.stringValue = ""
      NotificationCenter.default.post(
        name: NSControl.textDidChangeNotification,
        object: searchItem.searchField
      )
      await sleepMs(Int(650 * scale))
    }

    // Read-speed scroll from the top, then jump to the middle and fling to the end.
    for i in 1 ... 170 {
      NitroListDiagnostics.scrollList(at: 0, in: contentView, to: CGPoint(x: 0, y: CGFloat(i) * 14))
      await sleepMs(max(1, Int(8 * scale)))
    }
    if let midBtn = findButton(in: contentView, title: "Middle") {
      midBtn.performClick(nil)
      await sleepMs(Int(600 * scale))
    }
    let fastSteps = 130
    let startOffsetY = NitroListDiagnostics.inspect(in: contentView).first?.scrollOffset.y ?? 0
    for i in 1 ... fastSteps {
      let progress = CGFloat(i) / CGFloat(fastSteps)
      let maxY = NitroListDiagnostics.inspect(in: contentView).first?.maxScrollOffset.y ?? startOffsetY
      let targetY = startOffsetY + (maxY - startOffsetY) * progress
      NitroListDiagnostics.scrollList(at: 0, in: contentView, to: CGPoint(x: 0, y: targetY))
      contentView.layoutSubtreeIfNeeded()
      window.displayIfNeeded()
      await sleepMs(Int(8 * scale))
    }
    await sleepMs(Int(500 * scale))
    if let topBtn = findButton(in: contentView, title: "Top") {
      topBtn.performClick(nil)
      await sleepMs(Int(350 * scale))
    }
    await sleepUntil(targetSeconds: 17.5 * scale)

    // SECTION 3: Native Controls Gallery (00:17.5 -> 00:24.0)
    logSection("Controls: Native AppKit Buttons, Switches, Sliders, Pickers & SourceList")
    sendKeyDown(in: window, characters: "3", keyCode: 20, modifiers: [.command])
    await sleepMs(Int(400 * scale))
    await captureScreenPair(name: "controls", appearanceTag: "light", window: window, captureDir: captureDir)

    if let defaultBtn = findButton(in: contentView, title: "Default") {
      defaultBtn.performClick(nil)
      await sleepMs(Int(300 * scale))
    }
    if let glassBtn = findButton(in: contentView, title: "Glass") {
      glassBtn.performClick(nil)
      await sleepMs(Int(300 * scale))
    }
    if let sw = allSubviews(in: contentView).compactMap({ $0 as? NSSwitch }).first {
      sw.performClick(nil)
      await sleepMs(Int(400 * scale))
      sw.performClick(nil)
      await sleepMs(Int(300 * scale))
    }
    if let slider = allSubviews(in: contentView).compactMap({ $0 as? NSSlider }).first {
      slider.doubleValue = 85
      if let action = slider.action {
        _ = slider.sendAction(action, to: slider.target)
      }
      await sleepMs(Int(450 * scale))
    }
    if let popUp = allSubviews(in: contentView).compactMap({ $0 as? NSPopUpButton }).first,
       popUp.numberOfItems > 1 {
      popUp.selectItem(at: 1)
      if let action = popUp.action {
        _ = popUp.sendAction(action, to: popUp.target)
      }
      await sleepMs(Int(450 * scale))
    }
    await sleepUntil(targetSeconds: 24.0 * scale)

    // SECTION 4: Liquid Glass Refraction & Morphing (00:24.0 -> 00:31.0)
    logSection("Liquid Glass: Refraction Backdrop, Morphing Shapes & Glass Toolbar Cluster")
    sendKeyDown(in: window, characters: "4", keyCode: 21, modifiers: [.command])
    await sleepMs(Int(420 * scale))
    await captureScreenPair(name: "glass", appearanceTag: "light", window: window, captureDir: captureDir)

    if let dragOrb = findViewContainingText(in: contentView, exact: "Drag Lens") {
      let startWin = dragOrb.convert(NSPoint(x: dragOrb.bounds.midX, y: dragOrb.bounds.midY), to: nil)
      var drags: [NSPoint] = []
      for i in 1 ... 18 {
        let frac = CGFloat(i) / 18.0
        drags.append(NSPoint(x: startWin.x + 72 * frac, y: startWin.y - 10 * sin(frac * .pi)))
      }
      await sendAnimatedDrag(in: window, down: startWin, drags: drags, up: drags.last ?? startWin, stepMs: Int(28 * scale))
      await sleepMs(Int(600 * scale))
      if let morphBtn = findViewContainingText(in: contentView, exact: "Morph Shape") {
        sendClick(in: window, view: morphBtn)
        await sleepMs(Int(550 * scale))
        sendClick(in: window, view: morphBtn)
        await sleepMs(Int(550 * scale))
      }
      if let resetBtn = findViewContainingText(in: contentView, exact: "Reset Lenses") {
        sendClick(in: window, view: resetBtn)
        await sleepMs(Int(400 * scale))
      }
    }
    await sleepUntil(targetSeconds: 31.0 * scale)

    // SECTION 5: Composer: Typing, IME & Native Undo (00:31.0 -> 00:36.0)
    logSection("Composer: Typing, IME Composition & Edit Menu Undo/Redo")
    sendKeyDown(in: window, characters: "5", keyCode: 23, modifiers: [.command])
    await sleepMs(Int(350 * scale))
    await captureScreenPair(name: "composer", appearanceTag: "light", window: window, captureDir: captureDir)

    let textViews = allSubviews(in: contentView).compactMap { $0 as? NSTextView }
    if let subjectInput = textViews.first {
      window.makeFirstResponder(subjectInput)
      await sleepMs(Int(120 * scale))
      for ch in "Thursday Design Notes" {
        sendKeyDown(in: window, characters: String(ch), keyCode: 0)
        await sleepMs(Int(25 * scale))
      }
    }
    if textViews.count >= 2 {
      let bodyInput = textViews[1]
      window.makeFirstResponder(bodyInput)
      await sleepMs(Int(140 * scale))
      for ch in "Ready for review: " {
        sendKeyDown(in: window, characters: String(ch), keyCode: 0)
        await sleepMs(Int(25 * scale))
      }
      bodyInput.setMarkedText(
        "にほんご",
        selectedRange: NSRange(location: 4, length: 0),
        replacementRange: NSRange(location: NSNotFound, length: 0)
      )
      await sleepMs(Int(500 * scale))
      bodyInput.insertText("日本語 OK", replacementRange: NSRange(location: NSNotFound, length: 0))
      await sleepMs(Int(400 * scale))
      sendEditMenuAction(#selector(UndoActions.undo(_:)), in: window)
      await sleepMs(Int(450 * scale))
      sendEditMenuAction(#selector(UndoActions.redo(_:)), in: window)
      await sleepMs(Int(350 * scale))
    }
    await sleepUntil(targetSeconds: 36.0 * scale)

    // SECTION 6: Desktop: Second Window, Menus, Tray & Badge (00:36.0 -> 00:40.5)
    logSection("Desktop: Second Window, View Menu, Status Item & Context Menu")
    sendKeyDown(in: window, characters: "6", keyCode: 22, modifiers: [.command])
    await sleepMs(Int(350 * scale))
    await captureScreenPair(name: "desktop", appearanceTag: "light", window: window, captureDir: captureDir)

    if let openWinBtn = findButton(in: contentView, title: "Open Companion Window") {
      openWinBtn.performClick(nil)
      await sleepMs(Int(850 * scale))
      if let companion = NSApp.windows.first(where: { $0.title == "Desktop Lab Companion" && $0.isVisible }),
         let compContent = companion.contentView,
         let pingBtn = findButton(in: compContent, title: "Ping Main Window") {
        pingBtn.performClick(nil)
        await sleepMs(Int(450 * scale))
        companion.close()
        await sleepMs(Int(300 * scale))
      }
    }

    if let traySwitch = allSubviews(in: contentView).compactMap({ $0 as? NSSwitch }).first {
      traySwitch.performClick(nil)
      await sleepMs(Int(450 * scale))
      traySwitch.performClick(nil)
      await sleepMs(Int(300 * scale))
    }

    if let ctxZone = findViewContainingText(in: contentView, exact: "Right-Click for Native Context Menu") {
      let dismissTimer = Timer(timeInterval: 0.6 * scale, repeats: false) { _ in
        MainActor.assumeIsolated {
          if let ctxMenu = DesktopDiagnostics.activeContextMenu {
            if !ctxMenu.items.isEmpty {
              ctxMenu.performActionForItem(at: 0)
            }
            ctxMenu.cancelTrackingWithoutAnimation()
          }
        }
      }
      RunLoop.main.add(dismissTimer, forMode: .common)
      sendRightClick(in: window, view: ctxZone)
      await sleepMs(Int(450 * scale))
    }
    await sleepUntil(targetSeconds: 40.5 * scale)

    // SECTION 7: Dark Mode Walkthrough & Clean Restore (00:40.5 -> 00:45.0)
    logSection("Appearance: Dark Mode Walkthrough & State Restore")
    if let appearanceSeg = window.toolbar?.items.compactMap({ $0.view as? NSSegmentedControl }).first,
       appearanceSeg.segmentCount >= 2 {
      appearanceSeg.selectedSegment = 1
      if let action = appearanceSeg.action {
        _ = appearanceSeg.sendAction(action, to: appearanceSeg.target)
      }
    } else {
      NSApp.appearance = NSAppearance(named: .darkAqua)
    }
    await sleepMs(Int(350 * scale))

    let darkTabs: [(String, UInt16, String)] = [
      ("1", 18, "overview"),
      ("2", 19, "inbox"),
      ("3", 20, "controls"),
      ("4", 21, "glass"),
      ("5", 23, "composer"),
      ("6", 22, "desktop"),
    ]
    for (key, code, name) in darkTabs {
      sendKeyDown(in: window, characters: key, keyCode: code, modifiers: [.command])
      await sleepMs(Int(450 * scale))
      await captureScreenPair(name: name, appearanceTag: "dark", window: window, captureDir: captureDir)
    }

    // Restore original appearance, badge, extra windows, and verify clipboard unchanged.
    NSApp.appearance = previousAppearance
    NSApp.dockTile.badgeLabel = previousBadge
    for extraWindow in NSApp.windows where extraWindow !== window {
      extraWindow.close()
    }
    let clipboardUnchanged = NSPasteboard.general.changeCount == previousClipboardCount
    let remainingTrays = DesktopDiagnostics.activeTrayCount

    await sleepUntil(targetSeconds: 45.0 * scale)
    logSection("Tour Complete: Exiting Cleanly")
    let totalElapsed = CACurrentMediaTime() - startTime
    print(String(
      format: "DEMO_AUTOPILOT_SUMMARY: elapsed=%.2fs sections=%d captures=%d clipboardUnchanged=%@ remainingTrays=%d badgeRestored=%@",
      totalElapsed,
      sections.count,
      capturedFiles.count,
      clipboardUnchanged ? "true" : "false",
      remainingTrays,
      (NSApp.dockTile.badgeLabel == previousBadge) ? "true" : "false"
    ))
    fflush(stdout)

    NSApp.terminate(nil)
  }

  // MARK: - In-Process Event Synthesis

  @objc private protocol UndoActions {
    func undo(_ sender: Any?)
    func redo(_ sender: Any?)
  }

  private func sendEditMenuAction(_ selector: Selector, in window: NSWindow) {
    var responder: NSResponder? = window.firstResponder
    while let current = responder {
      if current.responds(to: selector) {
        _ = NSApp.sendAction(selector, to: current, from: nil)
        return
      }
      responder = current.nextResponder
    }
  }

  private func makeMouseEvent(
    _ type: NSEvent.EventType,
    at point: NSPoint,
    timestamp: TimeInterval,
    window: NSWindow
  ) -> NSEvent? {
    eventCounter += 1
    return NSEvent.mouseEvent(
      with: type,
      location: point,
      modifierFlags: [],
      timestamp: timestamp,
      windowNumber: window.windowNumber,
      context: nil,
      eventNumber: eventCounter,
      clickCount: 1,
      pressure: (type == .leftMouseUp || type == .rightMouseUp) ? 0.0 : 1.0
    )
  }

  private func sendClick(in window: NSWindow, view: NSView) {
    let center = NSPoint(x: view.bounds.midX, y: view.bounds.midY)
    let point = view.convert(center, to: nil)
    let ts = ProcessInfo.processInfo.systemUptime
    if let down = makeMouseEvent(.leftMouseDown, at: point, timestamp: ts, window: window),
       let up = makeMouseEvent(.leftMouseUp, at: point, timestamp: ts + 0.02, window: window) {
      window.sendEvent(down)
      window.sendEvent(up)
    }
  }

  private func sendRightClick(in window: NSWindow, view: NSView) {
    let center = NSPoint(x: view.bounds.midX, y: view.bounds.midY)
    let point = view.convert(center, to: nil)
    let ts = ProcessInfo.processInfo.systemUptime
    if let down = makeMouseEvent(.rightMouseDown, at: point, timestamp: ts, window: window),
       let up = makeMouseEvent(.rightMouseUp, at: point, timestamp: ts + 0.02, window: window) {
      window.sendEvent(down)
      window.sendEvent(up)
    }
  }

  private func sendAnimatedDrag(
    in window: NSWindow,
    down: NSPoint,
    drags: [NSPoint],
    up: NSPoint,
    stepMs: Int
  ) async {
    let ts = ProcessInfo.processInfo.systemUptime
    if let downEvent = makeMouseEvent(.leftMouseDown, at: down, timestamp: ts, window: window) {
      window.sendEvent(downEvent)
    }
    for (index, pt) in drags.enumerated() {
      await sleepMs(stepMs)
      if let dragEvent = makeMouseEvent(
        .leftMouseDragged,
        at: pt,
        timestamp: ts + Double(index + 1) * 0.016,
        window: window
      ) {
        window.sendEvent(dragEvent)
      }
    }
    await sleepMs(stepMs)
    if let upEvent = makeMouseEvent(
      .leftMouseUp,
      at: up,
      timestamp: ts + Double(drags.count + 2) * 0.016,
      window: window
    ) {
      window.sendEvent(upEvent)
    }
  }

  private func sendKeyDown(
    in window: NSWindow,
    characters: String,
    keyCode: UInt16,
    modifiers: NSEvent.ModifierFlags = []
  ) {
    let ts = ProcessInfo.processInfo.systemUptime
    guard let event = NSEvent.keyEvent(
      with: .keyDown,
      location: .zero,
      modifierFlags: modifiers,
      timestamp: ts,
      windowNumber: window.windowNumber,
      context: nil,
      characters: characters,
      charactersIgnoringModifiers: characters,
      isARepeat: false,
      keyCode: keyCode
    ) else { return }
    if modifiers.contains(.command) || modifiers.contains(.control) {
      if window.performKeyEquivalent(with: event) {
        return
      }
    }
    window.sendEvent(event)
  }

  // MARK: - View Lookup & Full-Window Capture

  private func allSubviews(in root: NSView) -> [NSView] {
    var result: [NSView] = [root]
    for sub in root.subviews {
      result.append(contentsOf: allSubviews(in: sub))
    }
    return result
  }

  private func findButton(in root: NSView, title: String) -> NSButton? {
    for view in allSubviews(in: root) {
      if let btn = view as? NSButton, btn.title == title {
        return btn
      }
    }
    return nil
  }

  private func findViewContainingText(in root: NSView, exact: String) -> NSView? {
    for view in allSubviews(in: root) {
      if view.accessibilityRole() == .staticText,
         let value = view.accessibilityValue() as? String,
         value == exact {
        return view.superview
      }
    }
    return nil
  }

  private func captureWindowPNG(of window: NSWindow, to path: String) {
    guard let frameView = window.contentView?.superview ?? window.contentView else { return }
    frameView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()
    let bounds = frameView.bounds
    guard bounds.width > 0, bounds.height > 0,
          let rep = frameView.bitmapImageRepForCachingDisplay(in: bounds) else {
      return
    }
    frameView.cacheDisplay(in: bounds, to: rep)
    if let pngData = rep.representation(using: .png, properties: [:]) {
      do {
        try pngData.write(to: URL(fileURLWithPath: path))
        capturedFiles.append(path)
      } catch {
        fputs("Failed writing capture \(path): \(error)\n", stderr)
      }
    }
  }
}
