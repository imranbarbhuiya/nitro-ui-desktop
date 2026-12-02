import AppKit
import Foundation
import NitroUIRuntime

private struct RectSnapshot: Codable {
  let x: Double
  let y: Double
  let width: Double
  let height: Double

  init(_ rect: NSRect) {
    x = Double(rect.origin.x)
    y = Double(rect.origin.y)
    width = Double(rect.size.width)
    height = Double(rect.size.height)
  }
}

private struct SelfTestResult: Codable {
  let passed: Bool
  let counterBefore: String
  let counterAfterClick: String
  let counterAfterReopen: String
  let windowSizeBefore: RectSnapshot
  let windowSizeAfterResize: RectSnapshot
  let cardFrameBefore: RectSnapshot
  let cardFrameAfterResize: RectSnapshot
  let buttonFrameBefore: RectSnapshot
  let buttonFrameAfterResize: RectSnapshot
  let closedSuccessfully: Bool
  let reopenedSuccessfully: Bool
  let screenshotPath: String
  let failures: [String]
}

@MainActor
final class ExampleAppDelegate: NitroUIAppDelegate {
  override var windowTitle: String { "NitroUI macOS Example" }
  override var defaultContentSize: CGSize { CGSize(width: 640, height: 480) }

  override func applicationDidFinishLaunching(_ notification: Notification) {
    super.applicationDidFinishLaunching(notification)
    if ProcessInfo.processInfo.environment["NITRO_MACOS_SELF_TEST"] == "1" {
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
        self.startSelfTest()
      }
    } else {
      NSApp.activate(ignoringOtherApps: true)
    }
  }

  private func startSelfTest() {
    var failures: [String] = []
    guard let window = self.window, let contentView = window.contentView else {
      fputs("SELF_TEST_ERROR: Missing main window or contentView\n", stderr)
      exit(1)
    }

    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()

    let counterBefore = findCounterText(in: contentView) ?? "<missing>"
    if counterBefore != "Count: 0" {
      failures.append("Expected initial counter 'Count: 0', got '\(counterBefore)'")
    }

    guard let buttonView = findClickableView(in: contentView) else {
      fputs("SELF_TEST_ERROR: Could not locate clickable button view\n", stderr)
      exit(1)
    }
    guard let cardView = findCardView(in: contentView) else {
      fputs("SELF_TEST_ERROR: Could not locate card container view\n", stderr)
      exit(1)
    }

    let windowSizeBefore = RectSnapshot(contentView.bounds)
    let cardFrameBefore = RectSnapshot(cardView.frame)
    let buttonFrameBefore = RectSnapshot(buttonView.frame)

    // Send a real NSEvent left-click through NSWindow.sendEvent at the button center.
    let buttonCenter = NSPoint(x: buttonView.bounds.midX, y: buttonView.bounds.midY)
    let windowPoint = buttonView.convert(buttonCenter, to: nil)
    let timestamp = ProcessInfo.processInfo.systemUptime
    if let mouseDown = NSEvent.mouseEvent(
      with: .leftMouseDown,
      location: windowPoint,
      modifierFlags: [],
      timestamp: timestamp,
      windowNumber: window.windowNumber,
      context: nil,
      eventNumber: 1,
      clickCount: 1,
      pressure: 1.0
    ), let mouseUp = NSEvent.mouseEvent(
      with: .leftMouseUp,
      location: windowPoint,
      modifierFlags: [],
      timestamp: timestamp + 0.02,
      windowNumber: window.windowNumber,
      context: nil,
      eventNumber: 2,
      clickCount: 1,
      pressure: 0.0
    ) {
      window.sendEvent(mouseDown)
      window.sendEvent(mouseUp)
    } else {
      failures.append("Failed to construct NSEvent mouse events")
    }

    // Yield back to DispatchQueue.main so React's scheduled commit (via HybridTimers) flushes.
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) {
      self.continueAfterClick(
        window: window,
        contentView: contentView,
        cardView: cardView,
        buttonView: buttonView,
        counterBefore: counterBefore,
        windowSizeBefore: windowSizeBefore,
        cardFrameBefore: cardFrameBefore,
        buttonFrameBefore: buttonFrameBefore,
        failures: failures
      )
    }
  }

  private func continueAfterClick(
    window: NSWindow,
    contentView: NSView,
    cardView: NSView,
    buttonView: NSView,
    counterBefore: String,
    windowSizeBefore: RectSnapshot,
    cardFrameBefore: RectSnapshot,
    buttonFrameBefore: RectSnapshot,
    failures initialFailures: [String]
  ) {
    var failures = initialFailures
    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()

    let counterAfterClick = findCounterText(in: contentView) ?? "<missing>"
    if counterAfterClick != "Count: 1" {
      failures.append("Expected counter 'Count: 1' after click, got '\(counterAfterClick)'")
    }

    // Capture window contents from inside the process after the click update renders.
    let screenshotPath = ProcessInfo.processInfo.environment["NITRO_MACOS_SCREENSHOT_PATH"]
      ?? "/tmp/nitro-macos-example.png"
    do {
      try capturePNG(of: contentView, to: screenshotPath)
    } catch {
      failures.append("Failed to capture PNG: \(error)")
    }

    // Resize window and yield to let Starlight flex relayout commit.
    window.setContentSize(NSSize(width: 900, height: 600))
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) {
      self.finishSelfTest(
        window: window,
        contentView: contentView,
        cardView: cardView,
        buttonView: buttonView,
        counterBefore: counterBefore,
        counterAfterClick: counterAfterClick,
        windowSizeBefore: windowSizeBefore,
        cardFrameBefore: cardFrameBefore,
        buttonFrameBefore: buttonFrameBefore,
        screenshotPath: screenshotPath,
        failures: failures
      )
    }
  }

  private func finishSelfTest(
    window: NSWindow,
    contentView: NSView,
    cardView: NSView,
    buttonView: NSView,
    counterBefore: String,
    counterAfterClick: String,
    windowSizeBefore: RectSnapshot,
    cardFrameBefore: RectSnapshot,
    buttonFrameBefore: RectSnapshot,
    screenshotPath: String,
    failures initialFailures: [String]
  ) {
    var failures = initialFailures
    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()

    let windowSizeAfterResize = RectSnapshot(contentView.bounds)
    let cardFrameAfterResize = RectSnapshot(cardView.frame)
    let buttonFrameAfterResize = RectSnapshot(buttonView.frame)

    if cardFrameAfterResize.width <= cardFrameBefore.width {
      failures.append(
        "Expected card width to grow on resize (\(cardFrameBefore.width) -> \(cardFrameAfterResize.width))"
      )
    }
    if cardFrameAfterResize.height <= cardFrameBefore.height {
      failures.append(
        "Expected card height to grow on resize (\(cardFrameBefore.height) -> \(cardFrameAfterResize.height))"
      )
    }
    if buttonFrameAfterResize.x <= buttonFrameBefore.x {
      failures.append(
        "Expected centered button x to shift right on wider window (\(buttonFrameBefore.x) -> \(buttonFrameAfterResize.x))"
      )
    }

    // Verify window close and reopen preserve React state.
    window.close()
    let closedSuccessfully = !window.isVisible
    if !closedSuccessfully {
      failures.append("Window remained visible after close()")
    }
    _ = applicationShouldHandleReopen(NSApp, hasVisibleWindows: false)
    let reopenedSuccessfully = window.isVisible
    if !reopenedSuccessfully {
      failures.append("Window did not become visible after reopen")
    }
    let counterAfterReopen = findCounterText(in: contentView) ?? "<missing>"
    if counterAfterReopen != "Count: 1" {
      failures.append("Expected counter 'Count: 1' after reopen, got '\(counterAfterReopen)'")
    }

    let result = SelfTestResult(
      passed: failures.isEmpty,
      counterBefore: counterBefore,
      counterAfterClick: counterAfterClick,
      counterAfterReopen: counterAfterReopen,
      windowSizeBefore: windowSizeBefore,
      windowSizeAfterResize: windowSizeAfterResize,
      cardFrameBefore: cardFrameBefore,
      cardFrameAfterResize: cardFrameAfterResize,
      buttonFrameBefore: buttonFrameBefore,
      buttonFrameAfterResize: buttonFrameAfterResize,
      closedSuccessfully: closedSuccessfully,
      reopenedSuccessfully: reopenedSuccessfully,
      screenshotPath: screenshotPath,
      failures: failures
    )

    let encoder = JSONEncoder()
    encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
    if let data = try? encoder.encode(result), let json = String(data: data, encoding: .utf8) {
      print("SELF_TEST_RESULT:\n\(json)")
      if let outputPath = ProcessInfo.processInfo.environment["NITRO_MACOS_SELF_TEST_OUTPUT"] {
        try? data.write(to: URL(fileURLWithPath: outputPath))
      }
    }
    fflush(stdout)
    exit(result.passed ? 0 : 1)
  }

  private func allSubviews(in root: NSView) -> [NSView] {
    var result: [NSView] = [root]
    for subview in root.subviews {
      result.append(contentsOf: allSubviews(in: subview))
    }
    return result
  }

  private func findCounterText(in root: NSView) -> String? {
    for view in allSubviews(in: root) {
      if view.accessibilityRole() == .staticText,
         let value = view.accessibilityValue() as? String,
         value.hasPrefix("Count: ") {
        return value
      }
    }
    return nil
  }

  private func findClickableView(in root: NSView) -> NSView? {
    for view in allSubviews(in: root) {
      if view.gestureRecognizers.contains(where: { $0 is NSClickGestureRecognizer }) {
        return view
      }
    }
    return nil
  }

  private func findCardView(in root: NSView) -> NSView? {
    // Root contentView -> App root View -> Card View (first subview).
    return root.subviews.first?.subviews.first
  }

  private func capturePNG(of view: NSView, to path: String) throws {
    let bounds = view.bounds
    guard let rep = view.bitmapImageRepForCachingDisplay(in: bounds) else {
      throw NSError(domain: "NitroMacOSExample", code: 1, userInfo: [
        NSLocalizedDescriptionKey: "Failed to allocate NSBitmapImageRep for bounds \(bounds)",
      ])
    }
    view.cacheDisplay(in: bounds, to: rep)
    guard let pngData = rep.representation(using: .png, properties: [:]) else {
      throw NSError(domain: "NitroMacOSExample", code: 2, userInfo: [
        NSLocalizedDescriptionKey: "Failed to encode PNG data",
      ])
    }
    try pngData.write(to: URL(fileURLWithPath: path))
  }
}

@main
struct NitroMacOSExampleMain {
  @MainActor
  static func main() {
    let app = NSApplication.shared
    app.setActivationPolicy(.regular)
    let delegate = ExampleAppDelegate()
    app.delegate = delegate
    withExtendedLifetime(delegate) {
      app.run()
    }
  }
}
