internal import NitroModules

final class HybridFonts: HybridFontsSpec {
  static func registerFont(name: String, data: ArrayBuffer) throws {
    try AssetFonts.registerFont(name: name, data: data.toData(copyIfNeeded: true))
  }
}
