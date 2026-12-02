public import AppKit

public protocol Window {
  var window: NSWindow { get }
}

final class NitroWindow: NSWindow {
  override var canBecomeKey: Bool { true }
  override var canBecomeMain: Bool { true }

  private var isTextInputFirstResponder: Bool {
    firstResponder is NSText
  }

  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    if event.type == .keyDown,
       let controller = contentViewController as? CustomViewController,
       controller.handleKeyEvent(event, requireCommandOrControl: isTextInputFirstResponder) {
      return true
    }
    return super.performKeyEquivalent(with: event)
  }

  override func keyDown(with event: NSEvent) {
    if !isTextInputFirstResponder,
       let controller = contentViewController as? CustomViewController,
       controller.handleKeyEvent(event, requireCommandOrControl: false) {
      return
    }
    super.keyDown(with: event)
  }
}
