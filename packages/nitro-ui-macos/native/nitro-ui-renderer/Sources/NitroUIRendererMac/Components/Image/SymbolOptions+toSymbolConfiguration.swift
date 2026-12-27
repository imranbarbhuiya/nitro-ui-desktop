internal import AppKit

extension SymbolOptions {
  /// Returns `nil` when neither field is set, so the symbol keeps the system defaults.
  func toSymbolConfiguration() -> NSImage.SymbolConfiguration? {
    guard weight != nil || scale != nil else { return nil }
    // AppKit sets the weight only together with a point size, so this uses the size symbols have by default.
    var configuration = NSImage.SymbolConfiguration(
      pointSize: NSFont.systemFontSize,
      weight: weight?.toNSFontWeight() ?? .regular
    )
    if let scale {
      configuration = configuration.applying(NSImage.SymbolConfiguration(scale: scale.toAppKit()))
    }
    return configuration
  }
}

private extension SymbolWeight {
  func toNSFontWeight() -> NSFont.Weight {
    switch self {
    case .ultralight: return .ultraLight
    case .thin: return .thin
    case .light: return .light
    case .regular: return .regular
    case .medium: return .medium
    case .semibold: return .semibold
    case .bold: return .bold
    case .heavy: return .heavy
    case .black: return .black
    }
  }
}

private extension SymbolScale {
  func toAppKit() -> NSImage.SymbolScale {
    switch self {
    case .small: return .small
    case .medium: return .medium
    case .large: return .large
    }
  }
}
