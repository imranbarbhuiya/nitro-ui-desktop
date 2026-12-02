public import AppKit

public protocol Window {
  var window: NSWindow { get }
}

final class NitroWindow: NSWindow {
  override var canBecomeKey: Bool { true }
  override var canBecomeMain: Bool { true }
}
