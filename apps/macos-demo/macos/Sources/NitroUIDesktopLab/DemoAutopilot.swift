import AppKit
import CoreGraphics
import CoreVideo
import Foundation
import Metal
import NitroDesktop
import NitroUIRenderer
import NitroUIRuntime
import QuartzCore

/// Env-gated (`NITRO_DEMO_AUTOPILOT=1`) 45-second in-process tour of NitroUI Desktop Lab.
/// Drives the app exclusively via real in-process `NSEvent`s sent through the window (no host input,
/// no screen recording, no system permissions), prints timestamps per section, captures light & dark
/// screenshots when `NITRO_DEMO_CAPTURE_DIR` is set, and restores prior appearance/tray/badge/clipboard.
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
    let scale: Double = fastMode ? 0.25 : 1.0

    if let captureDir, !captureDir.isEmpty {
      try? FileManager.default.createDirectory(atPath: captureDir, withIntermediateDirectories: true)
    }

    startTime = CACurrentMediaTime()
    print("=== NitroUI Desktop Lab Autopilot Tour (target ~\(fastMode ? 12 : 45)s) ===")
    fflush(stdout)

    // Start in Light appearance for deterministic visual tour.
    NSApp.appearance = NSAppearance(named: .aqua)
    window.setContentSize(NSSize(width: 1120, height: 740))
    await sleepMs(250)
    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()

    // SECTION 1: Home (00:00.0 -> 00:06.0)
    logSection("Home: Light Mode, Counter & Live Resize")
    if let captureDir {
      capturePNG(of: contentView, to: "\(captureDir)/demo-home-light.png")
    }
    if let incBtn = findViewContainingText(in: contentView, exact: "Increment") {
      for _ in 0 ..< 3 {
        sendClick(in: window, view: incBtn)
        await sleepMs(Int(380 * scale))
      }
    }
    // Smooth live window resize down to 920x620 and back to 1120x740.
    let resizeSteps = 16
    for i in 1 ... resizeSteps {
      let t = CGFloat(i) / CGFloat(resizeSteps)
      let w = 1120 - 200 * t
      let h = 740 - 120 * t
      window.setContentSize(NSSize(width: w, height: h))
      contentView.layoutSubtreeIfNeeded()
      window.displayIfNeeded()
      await sleepMs(Int(65 * scale))
    }
    await sleepMs(Int(400 * scale))
    for i in 1 ... resizeSteps {
      let t = CGFloat(i) / CGFloat(resizeSteps)
      let w = 920 + 200 * t
      let h = 620 + 120 * t
      window.setContentSize(NSSize(width: w, height: h))
      contentView.layoutSubtreeIfNeeded()
      window.displayIfNeeded()
      await sleepMs(Int(65 * scale))
    }
    await sleepUntil(targetSeconds: 6.0 * scale)

    // SECTION 2: Liquid Glass (00:06.0 -> 00:16.5)
    logSection("Liquid Glass: Dragging, Merging, Interactive Glass & Style Switches")
    sendKeyDown(in: window, characters: "2", keyCode: 19, modifiers: [.command])
    await sleepMs(Int(450 * scale))
    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()
    if let captureDir {
      capturePNG(of: contentView, to: "\(captureDir)/demo-glass-light.png")
    }

    // Drag the primary glass orb toward the second glass orb so NSGlassEffectContainerView merges them.
    if let dragOrb = findViewContainingText(in: contentView, exact: "Drag Lens") {
      let startWin = dragOrb.convert(NSPoint(x: dragOrb.bounds.midX, y: dragOrb.bounds.midY), to: nil)
      var drags: [NSPoint] = []
      for i in 1 ... 24 {
        let frac = CGFloat(i) / 24.0
        drags.append(NSPoint(x: startWin.x + 150 * frac, y: startWin.y - 12 * sin(frac * .pi)))
      }
      await sendAnimatedDrag(in: window, down: startWin, drags: drags, up: drags.last ?? startWin, stepMs: Int(32 * scale))
      await sleepMs(Int(950 * scale))

      // Drag back to original position.
      let backStart = drags.last ?? startWin
      var backDrags: [NSPoint] = []
      for i in 1 ... 20 {
        let frac = CGFloat(i) / 20.0
        backDrags.append(NSPoint(x: backStart.x - 150 * frac, y: backStart.y))
      }
      await sendAnimatedDrag(in: window, down: backStart, drags: backDrags, up: startWin, stepMs: Int(28 * scale))
    }

    // Click interactive glass buttons, toggle Clear/Regular and Tint swatches.
    if let pulseBtn = findViewContainingText(in: contentView, exact: "Pulse Action") {
      sendClick(in: window, view: pulseBtn)
      await sleepMs(Int(450 * scale))
      sendClick(in: window, view: pulseBtn)
      await sleepMs(Int(450 * scale))
    }
    if let clearBtn = findViewContainingText(in: contentView, exact: "Clear") {
      sendClick(in: window, view: clearBtn)
      await sleepMs(Int(800 * scale))
    }
    if let roseBtn = findViewContainingText(in: contentView, exact: "Rose") {
      sendClick(in: window, view: roseBtn)
      await sleepMs(Int(800 * scale))
    }
    if let regularBtn = findViewContainingText(in: contentView, exact: "Regular") {
      sendClick(in: window, view: regularBtn)
      await sleepMs(Int(500 * scale))
    }
    if let oceanBtn = findViewContainingText(in: contentView, exact: "Ocean") {
      sendClick(in: window, view: oceanBtn)
      await sleepMs(Int(400 * scale))
    }
    await sleepUntil(targetSeconds: 16.5 * scale)

    // SECTION 3: 100,000-Row List (00:16.5 -> 00:26.5)
    logSection("List (100,000 Rows): Slow Scroll, Fast Scroll to End & Measured FPS/Cells")
    sendKeyDown(in: window, characters: "3", keyCode: 20, modifiers: [.command])
    for _ in 0 ..< 80 {
      await sleepMs(30)
      contentView.layoutSubtreeIfNeeded()
      if let metrics = NitroListDiagnostics.inspect(in: contentView).first,
         metrics.totalItemCount == 100_000,
         metrics.activeCellCount > 0 {
        break
      }
    }
    // Wait briefly for first real FPS window and native cell telemetry to populate before capture.
    await sleepMs(450)
    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()
    if let captureDir {
      capturePNG(of: contentView, to: "\(captureDir)/demo-list-light.png")
    }

    // Slow scroll via real NSEvent scrollWheel ticks.
    if let listScroll = allSubviews(in: contentView).compactMap({ $0 as? NSScrollView }).first {
      let center = listScroll.convert(NSPoint(x: listScroll.bounds.midX, y: listScroll.bounds.midY), to: nil)
      for _ in 0 ..< 28 {
        sendScrollWheel(in: window, at: center, deltaX: 0, deltaY: -42)
        contentView.layoutSubtreeIfNeeded()
        window.displayIfNeeded()
        await sleepMs(Int(45 * scale))
      }
    }

    // Click Middle jump button, then fast DisplayLink-like programmatic scroll all the way to the End!
    if let midBtn = findViewContainingText(in: contentView, exact: "Middle (#50k)") {
      sendClick(in: window, view: midBtn)
      await sleepMs(Int(900 * scale))
    }

    let fastSteps = 75
    let startOffsetY = NitroListDiagnostics.inspect(in: contentView).first?.scrollOffset.y ?? 0
    for i in 1 ... fastSteps {
      let progress = CGFloat(i) / CGFloat(fastSteps)
      let maxY = NitroListDiagnostics.inspect(in: contentView).first?.maxScrollOffset.y ?? startOffsetY
      let targetY = startOffsetY + (maxY - startOffsetY) * progress
      NitroListDiagnostics.scrollList(at: 0, in: contentView, to: CGPoint(x: 0, y: targetY))
      contentView.layoutSubtreeIfNeeded()
      window.displayIfNeeded()
      await sleepMs(Int(28 * scale))
    }
    await sleepMs(Int(850 * scale))
    if let topBtn = findViewContainingText(in: contentView, exact: "Top (#1)") {
      sendClick(in: window, view: topBtn)
      await sleepMs(Int(400 * scale))
    }
    await sleepUntil(targetSeconds: 26.5 * scale)

    // SECTION 4: Input: Rich Composer, IME & Undo (00:26.5 -> 00:33.5)
    logSection("Input: Rich Composer, IME Composition & Native Undo")
    sendKeyDown(in: window, characters: "4", keyCode: 21, modifiers: [.command])
    await sleepMs(Int(350 * scale))
    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()
    if let captureDir {
      capturePNG(of: contentView, to: "\(captureDir)/demo-input-light.png")
    }

    let textViews = allSubviews(in: contentView).compactMap { $0 as? NSTextView }
    if let titleInput = textViews.first {
      sendClick(in: window, view: titleInput)
      await sleepMs(Int(150 * scale))
      for ch in "NitroUI Desktop Lab Notes" {
        sendKeyDown(in: window, characters: String(ch), keyCode: 0)
        await sleepMs(Int(35 * scale))
      }
      await sleepMs(Int(300 * scale))
    }
    if textViews.count >= 2 {
      let bodyInput = textViews[1]
      sendClick(in: window, view: bodyInput)
      await sleepMs(Int(180 * scale))
      for ch in "Native AppKit composer with IME: " {
        sendKeyDown(in: window, characters: String(ch), keyCode: 0)
        await sleepMs(Int(28 * scale))
      }
      // Real NSTextInputClient IME composition (marked text -> commit).
      bodyInput.setMarkedText(
        "にほんご",
        selectedRange: NSRange(location: 4, length: 0),
        replacementRange: NSRange(location: NSNotFound, length: 0)
      )
      await sleepMs(Int(650 * scale))
      bodyInput.insertText("日本語 OK", replacementRange: NSRange(location: NSNotFound, length: 0))
      await sleepMs(Int(550 * scale))
      // Exercise native Edit menu Undo and Redo via responder chain.
      sendEditMenuAction(#selector(UndoActions.undo(_:)), in: window)
      await sleepMs(Int(650 * scale))
      sendEditMenuAction(#selector(UndoActions.redo(_:)), in: window)
      await sleepMs(Int(450 * scale))
    }
    await sleepUntil(targetSeconds: 33.5 * scale)

    // SECTION 5: Desktop: Second Window, Context Menu, Tray, Badge (00:33.5 -> 00:41.0)
    logSection("Desktop: Second Window, Context Menu, Tray & Dock Badge")
    sendKeyDown(in: window, characters: "5", keyCode: 23, modifiers: [.command])
    await sleepMs(Int(350 * scale))
    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()
    if let captureDir {
      capturePNG(of: contentView, to: "\(captureDir)/demo-desktop-light.png")
    }

    // Open second window, interact with it, then close it cleanly.
    if let openWinBtn = findViewContainingText(in: contentView, exact: "Open Companion Window") {
      sendClick(in: window, view: openWinBtn)
      await sleepMs(Int(1100 * scale))
      if let companion = NSApp.windows.first(where: { $0 !== window && $0.isVisible }),
         let compContent = companion.contentView,
         let pingBtn = findViewContainingText(in: compContent, exact: "Ping Main Window") {
        sendClick(in: companion, view: pingBtn)
        await sleepMs(Int(550 * scale))
        companion.close()
        await sleepMs(Int(350 * scale))
      }
    }

    // Set Dock badge briefly, toggle tray briefly, and trigger native context menu via right-click.
    if let badgeBtn = findViewContainingText(in: contentView, exact: "Badge 3") {
      sendClick(in: window, view: badgeBtn)
      await sleepMs(Int(500 * scale))
    }
    if let trayBtn = findViewContainingText(in: contentView, exact: "Add Tray Item") {
      sendClick(in: window, view: trayBtn)
      await sleepMs(Int(550 * scale))
    }

    if let ctxZone = findViewContainingText(in: contentView, exact: "Right-Click for Native Context Menu") {
      let dismissTimer = Timer(timeInterval: 0.7 * scale, repeats: false) { _ in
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
      await sleepMs(Int(500 * scale))
    }

    // Remove tray item and clear Dock badge so we leave system state spotless.
    if let removeTrayBtn = findViewContainingText(in: contentView, exact: "Remove Tray Item") {
      sendClick(in: window, view: removeTrayBtn)
      await sleepMs(Int(250 * scale))
    }
    if let clearBadgeBtn = findViewContainingText(in: contentView, exact: "Clear Badge") {
      sendClick(in: window, view: clearBadgeBtn)
      await sleepMs(Int(250 * scale))
    }
    await sleepUntil(targetSeconds: 41.0 * scale)

    // SECTION 6: Dark Mode Tour & Clean Restore (00:41.0 -> 00:45.0)
    logSection("Appearance: Dark Mode Walkthrough & State Restore")
    if let darkBtn = findViewContainingText(in: contentView, exact: "Dark") {
      sendClick(in: window, view: darkBtn)
    } else {
      NSApp.appearance = NSAppearance(named: .darkAqua)
    }
    await sleepMs(Int(350 * scale))

    let darkTabs: [(String, UInt16, String)] = [
      ("1", 18, "demo-home-dark.png"),
      ("2", 19, "demo-glass-dark.png"),
      ("3", 20, "demo-list-dark.png"),
      ("4", 21, "demo-input-dark.png"),
      ("5", 23, "demo-desktop-dark.png"),
    ]
    for (key, code, filename) in darkTabs {
      sendKeyDown(in: window, characters: key, keyCode: code, modifiers: [.command])
      await sleepMs(Int(620 * scale))
      contentView.layoutSubtreeIfNeeded()
      window.displayIfNeeded()
      if let captureDir {
        capturePNG(of: contentView, to: "\(captureDir)/\(filename)")
      }
    }

    // Restore original appearance, badge, tray, and verify clipboard unchanged.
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

  // MARK: - In-Process NSEvent Synthesis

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
    let buttonNumber = (type == .rightMouseDown || type == .rightMouseUp) ? 1 : 0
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
    ) ?? {
      _ = buttonNumber
      return nil
    }()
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

  private func sendScrollWheel(
    in window: NSWindow,
    at windowPoint: NSPoint,
    deltaX: Int32,
    deltaY: Int32
  ) {
    guard let cgEvent = CGEvent(
      scrollWheelEvent2Source: nil,
      units: .pixel,
      wheelCount: 2,
      wheel1: deltaY,
      wheel2: deltaX,
      wheel3: 0
    ) else { return }
    let screenPoint = window.convertPoint(toScreen: windowPoint)
    if let primaryHeight = NSScreen.screens.first?.frame.height {
      cgEvent.location = CGPoint(x: screenPoint.x, y: primaryHeight - screenPoint.y)
    }
    guard let nsEvent = NSEvent(cgEvent: cgEvent) else { return }
    if let contentView = window.contentView {
      let contentPoint = contentView.convert(windowPoint, from: nil)
      let superPoint = contentView.superview.map { contentView.convert(contentPoint, to: $0) } ?? contentPoint
      if let hit = contentView.hitTest(superPoint) {
        hit.scrollWheel(with: nsEvent)
        return
      }
    }
    window.sendEvent(nsEvent)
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

  // MARK: - View Lookup & In-Process Capture

  private func allSubviews(in root: NSView) -> [NSView] {
    var result: [NSView] = [root]
    for sub in root.subviews {
      result.append(contentsOf: allSubviews(in: sub))
    }
    return result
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

  private func capturePNG(of view: NSView, to path: String) {
    view.layoutSubtreeIfNeeded()
    view.window?.displayIfNeeded()
    let scale = view.window?.backingScaleFactor ?? 2.0
    let width = max(1, Int(ceil(view.bounds.width * scale)))
    let height = max(1, Int(ceil(view.bounds.height * scale)))

    if let layer = view.layer,
       let device = MTLCreateSystemDefaultDevice(),
       let commandQueue = device.makeCommandQueue() {
      let desc = MTLTextureDescriptor.texture2DDescriptor(
        pixelFormat: .bgra8Unorm,
        width: width,
        height: height,
        mipmapped: false
      )
      desc.usage = [.renderTarget, .shaderRead]
      desc.storageMode = .shared
      if let texture = device.makeTexture(descriptor: desc) {
        let isDark = NSApp.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
        let host = CALayer()
        host.frame = CGRect(x: 0, y: 0, width: width, height: height)
        host.isGeometryFlipped = false
        host.backgroundColor = (
          isDark
            ? NSColor(srgbRed: 0.11, green: 0.12, blue: 0.15, alpha: 1.0)
            : NSColor(srgbRed: 0.93, green: 0.94, blue: 0.96, alpha: 1.0)
        ).cgColor

        let container = CALayer()
        container.frame = CGRect(x: 0, y: 0, width: view.bounds.width, height: view.bounds.height)
        container.anchorPoint = .zero
        container.position = .zero
        container.transform = CATransform3DMakeScale(scale, scale, 1)
        container.isGeometryFlipped = layer.isGeometryFlipped

        let originalSublayers = layer.sublayers ?? []
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        for sub in originalSublayers {
          sub.removeFromSuperlayer()
          container.addSublayer(sub)
        }
        host.addSublayer(container)
        CATransaction.commit()

        let colorSpace = CGColorSpaceCreateDeviceRGB()
        let renderer = CARenderer(
          mtlTexture: texture,
          options: [
            kCARendererMetalCommandQueue: commandQueue,
            kCARendererColorSpace: colorSpace,
          ]
        )
        renderer.layer = host
        renderer.bounds = CGRect(x: 0, y: 0, width: width, height: height)
        CATransaction.flush()
        renderer.beginFrame(atTime: CACurrentMediaTime(), timeStamp: nil)
        renderer.addUpdate(renderer.bounds)
        renderer.render()
        renderer.endFrame()
        if let cmdBuf = commandQueue.makeCommandBuffer() {
          cmdBuf.commit()
          cmdBuf.waitUntilCompleted()
        }

        CATransaction.begin()
        CATransaction.setDisableActions(true)
        for sub in originalSublayers {
          sub.removeFromSuperlayer()
          layer.addSublayer(sub)
        }
        CATransaction.commit()
        CATransaction.flush()

        let bytesPerRow = width * 4
        var bgra = [UInt8](repeating: 0, count: bytesPerRow * height)
        texture.getBytes(
          &bgra,
          bytesPerRow: bytesPerRow,
          from: MTLRegionMake2D(0, 0, width, height),
          mipmapLevel: 0
        )

        var flipped = [UInt8](repeating: 0, count: bytesPerRow * height)
        for row in 0 ..< height {
          let srcStart = (height - 1 - row) * bytesPerRow
          let dstStart = row * bytesPerRow
          flipped.replaceSubrange(
            dstStart ..< (dstStart + bytesPerRow),
            with: bgra[srcStart ..< (srcStart + bytesPerRow)]
          )
        }

        let bitmapInfo = CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
        if let provider = CGDataProvider(data: Data(flipped) as CFData),
           let cgImage = CGImage(
             width: width,
             height: height,
             bitsPerComponent: 8,
             bitsPerPixel: 32,
             bytesPerRow: bytesPerRow,
             space: colorSpace,
             bitmapInfo: CGBitmapInfo(rawValue: bitmapInfo),
             provider: provider,
             decode: nil,
             shouldInterpolate: true,
             intent: .defaultIntent
           ) {
          let rep = NSBitmapImageRep(cgImage: cgImage)
          rep.size = view.bounds.size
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
    }
  }
}
