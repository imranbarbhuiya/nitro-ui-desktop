internal import AppKit
internal import Foundation

enum BundledImage {
  /// Whether `name` refers to encoded bytes in a data asset rather than an image AppKit looks up by name.
  static func isDataAsset(_ name: String) -> Bool {
    return name.hasPrefix("nitro_webp_")
  }

  /// The encoded bytes of a data-asset image and the scale they were exported at. Like an image set, it picks the
  /// greatest scale at or below `displayScale`, or the smallest one if all are larger.
  static func dataAsset(named name: String, displayScale: CGFloat) -> (data: Data, scale: CGFloat)? {
    let scales: [Int]
    switch displayScale {
    case 3...: scales = [3, 2, 1]
    case 2..<3: scales = [2, 1, 3]
    default: scales = [1, 2, 3]
    }
    for scale in scales {
      if let asset = NSDataAsset(name: "\(name)_\(scale)x") {
        return (asset.data, CGFloat(scale))
      }
    }
    return nil
  }

  /// Loads a bundled image. Call it on the main thread: AppKit looks named images up there.
  static func load(named name: String, displayScale: CGFloat) -> NSImage? {
    guard isDataAsset(name) else {
      if let image = Bundle.main.image(forResource: NSImage.Name(name)) {
        return image
      }
      return NSImage(named: NSImage.Name(name))
    }
    guard let asset = dataAsset(named: name, displayScale: displayScale) else { return nil }
    return NSImage.decoded(from: asset.data, scale: asset.scale)
  }
}
