import AppKit
import Foundation

/// Mouse focus for text inputs, driven with synthesized events sent through `NSWindow.sendEvent`
/// like real hardware input.
extension SelfTestRunner {
  // MARK: - TextInput click focus

  /// Runs before anything else on the Inputs tab, so no input has been focused or filled yet.
  func runTextInputClickFocusChecks(window: NSWindow, contentView: NSView) async {
    let editors = allSubviews(in: contentView).compactMap { $0 as? NSTextView }
    guard editors.count >= 3 else {
      record("textInput.clickFocus.found", passed: false, detail: "Expected 3 NSTextViews, found \(editors.count)")
      return
    }
    for (name, editor) in [("single1", editors[0]), ("single2", editors[1]), ("multiline", editors[2])] {
      guard let host = editor.enclosingScrollView?.superview else {
        record("textInput.clickFocus.\(name)", passed: false, detail: "Missing input host view")
        continue
      }
      _ = window.makeFirstResponder(nil)
      let windowPoint = host.convert(NSPoint(x: host.bounds.midX, y: host.bounds.midY), to: nil)
      let hitView = contentView.superview?.hitTest(windowPoint) ?? contentView.hitTest(windowPoint)
      sendTrackedClick(in: window, at: windowPoint)
      await sleepMs(60)
      let focused = window.firstResponder === editor
      record(
        "textInput.clickFocus.\(name)",
        passed: focused,
        detail: "hit=\(hitView.map { String(describing: type(of: $0)) } ?? "nil") firstResponder=\(window.firstResponder.map { String(describing: type(of: $0)) } ?? "nil") text='\(editor.string)'"
      )
    }
    _ = window.makeFirstResponder(nil)
  }

  /// Queues the mouse-up before sending the mouse-down, like hardware input, so a view that tracks
  /// the mouse inside `mouseDown` (such as `NSTextView`) gets its mouse-up and returns.
  private func sendTrackedClick(in window: NSWindow, at windowPoint: NSPoint) {
    let timestamp = ProcessInfo.processInfo.systemUptime
    guard let down = NSEvent.mouseEvent(
      with: .leftMouseDown,
      location: windowPoint,
      modifierFlags: [],
      timestamp: timestamp,
      windowNumber: window.windowNumber,
      context: nil,
      eventNumber: 0,
      clickCount: 1,
      pressure: 1
    ), let up = NSEvent.mouseEvent(
      with: .leftMouseUp,
      location: windowPoint,
      modifierFlags: [],
      timestamp: timestamp + 0.05,
      windowNumber: window.windowNumber,
      context: nil,
      eventNumber: 0,
      clickCount: 1,
      pressure: 0
    ) else {
      record("textInput.clickFocus.makeEvent", passed: false, detail: "Failed to create mouse events")
      return
    }
    NSApp.postEvent(up, atStart: false)
    window.sendEvent(down)
  }
}
