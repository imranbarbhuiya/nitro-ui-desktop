internal import AppKit
internal import NitroModules

final class HybridKeyboard: HybridKeyboardSpec {
  static func dismiss(options: KeyboardDismissOptions?) throws -> any Promise<Void> {
    let keepFocus = options?.keepFocus ?? false
    guard keepFocus == false else {
      // Hardware keyboards on macOS have no software keyboard panel to dismiss while retaining focus.
      return .resolved()
    }

    let candidateWindows: [NSWindow] = [
      NSApp.keyWindow,
      NSApp.mainWindow,
    ].compactMap { $0 } + NSApp.windows

    for window in candidateWindows {
      guard let responder = window.firstResponder else { continue }
      if responder is NSText || responder is NSTextField || responder is NitroTextEditorView {
        window.makeFirstResponder(nil)
        break
      }
    }
    return .resolved()
  }
}
