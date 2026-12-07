internal import AppKit
internal import Foundation

enum BundledImage {
  /// Whether `name` refers to encoded bytes in a data asset rather than an image AppKit looks up by name.
  static func isDataAsset(_ name: String) -> Bool {
    return name.hasPrefix("nitro_webp_")
  }

  static func load(named name: String, displayScale: CGFloat, prepare: Bool = false) -> NSImage? {
    let resolvedScale = displayScale > 0 ? displayScale : (NSScreen.main?.backingScaleFactor ?? 2)
    guard isDataAsset(name) else {
      if let image = Bundle.main.image(forResource: NSImage.Name(name)) {
        return image
      }
      return NSImage(named: NSImage.Name(name))
    }

    let scales: [Int]
    switch resolvedScale {
    case 3...: scales = [3, 2, 1]
    case 2..<3: scales = [2, 1, 3]
    default: scales = [1, 2, 3]
    }
    for scale in scales {
      let assetName = "\(name)_\(scale)x"
      if let asset = NSDataAsset(name: assetName) {
        return NSImage.decoded(from: asset.data, scale: CGFloat(scale), prepare: prepare)
      }
    }
    return nil
  }
}
