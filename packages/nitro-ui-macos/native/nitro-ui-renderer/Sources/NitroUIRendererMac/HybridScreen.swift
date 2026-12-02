internal import AppKit
internal import NitroModules

final class HybridScreen: HybridScreenSpec {
  private let screen: NSScreen?

  var size: Size {
    guard let frame = screen?.frame else {
      return Size(width: 0, height: 0)
    }
    return Size(width: Double(frame.width), height: Double(frame.height))
  }

  var displayScale: Double {
    return Double(screen?.backingScaleFactor ?? 1.0)
  }

  // AppKit has no public display brightness API and HybridScreenSpec.brightness is non-throwing
  // `Double`, so report NaN rather than an invented value.
  var brightness: Double {
    return .nan
  }

  init(screen: NSScreen?) {
    self.screen = screen
    // The generated base initializer is empty. Wrapping this NSScreen cannot fail.
    try! super.init()
  }
}
