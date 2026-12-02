internal import NitroModules

final class HybridKeyboard: HybridKeyboardSpec {
  static func dismiss(options: KeyboardDismissOptions?) throws -> any Promise<Void> {
    throw RuntimeError("Keyboard.dismiss is not implemented on macOS yet.")
  }
}
