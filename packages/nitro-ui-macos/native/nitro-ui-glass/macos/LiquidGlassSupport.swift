internal import AppKit

enum LiquidGlassSupport {
  static let isSupported: Bool = {
    guard #available(macOS 26.0, *) else {
      return false
    }
    // NitroUI apps build with the macOS 27 SDK, so macOS 27 ignores UIDesignRequiresCompatibility.
    if #available(macOS 27.0, *) {
      return true
    }
    // An absent key means the app uses the new design.
    let requiresCompatibility =
      Bundle.main.object(forInfoDictionaryKey: "UIDesignRequiresCompatibility") as? Bool ?? false
    return !requiresCompatibility
  }()
}
