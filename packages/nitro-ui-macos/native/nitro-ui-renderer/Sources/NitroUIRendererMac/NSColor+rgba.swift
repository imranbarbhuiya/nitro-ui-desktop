public import AppKit
internal import NitroModules

extension UInt32 {
  /// The packed color for a number JavaScript passed as 0xRRGGBBAA. Throws for anything else.
  init(validRGBA rgba: some BinaryFloatingPoint) throws {
    guard let value = UInt32(exactly: rgba) else {
      throw RuntimeError("Invalid color \(rgba): expected an integer between 0 and 0xffffffff in 0xRRGGBBAA format.")
    }
    self = value
  }
}

extension NSColor {
  /// The color for a number JavaScript passed as 0xRRGGBBAA. Throws for anything else.
  public convenience init(rgba: some BinaryFloatingPoint) throws {
    self.init(rgba: try UInt32(validRGBA: rgba))
  }

  public convenience init(rgba: UInt32) {
    self.init(
      srgbRed: CGFloat((rgba >> 24) & 0xff) / 255,
      green: CGFloat((rgba >> 16) & 0xff) / 255,
      blue: CGFloat((rgba >> 8) & 0xff) / 255,
      alpha: CGFloat(rgba & 0xff) / 255
    )
  }

  /// The color packed as 0xRRGGBBAA, or nil if it cannot be converted to sRGB.
  public var rgba: UInt32? {
    guard let srgb = usingColorSpace(.sRGB) else { return nil }
    var red: CGFloat = 0
    var green: CGFloat = 0
    var blue: CGFloat = 0
    var alpha: CGFloat = 0
    srgb.getRed(&red, green: &green, blue: &blue, alpha: &alpha)
    guard red.isFinite, green.isFinite, blue.isFinite, alpha.isFinite else {
      return nil
    }
    func byte(_ component: CGFloat) -> UInt32 {
      return UInt32((min(1, max(0, component)) * 255).rounded())
    }
    return (byte(red) << 24) | (byte(green) << 16) | (byte(blue) << 8) | byte(alpha)
  }
}
