internal import NitroModules

final class HybridFonts: HybridFontsSpec {
  static func registerFont(name: String, data: ArrayBuffer) throws {
    throw RuntimeError("Fonts.registerFont is not implemented on macOS yet.")
  }
}
