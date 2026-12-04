internal import AppKit
internal import CoreText
internal import Foundation
internal import NitroModules

enum AssetFonts {
  // The AppKit renderer accesses the font cache on the main thread.
  nonisolated(unsafe) private static var descriptors: [String: CTFontDescriptor] = [:]

  static func registerFont(name: String, data: Data) throws {
    guard let descriptor = CTFontManagerCreateFontDescriptorFromData(data as CFData) else {
      throw RuntimeError("Font \(name) could not be decoded.")
    }
    let replaced = descriptors.updateValue(descriptor, forKey: name) != nil
    if replaced {
      LabelStyleCache.invalidate(fontName: name)
    }
  }

  static func load(name: String, size: CGFloat) throws -> NSFont {
    let descriptor: CTFontDescriptor
    if let cached = descriptors[name] {
      descriptor = cached
    } else if let asset = NSDataAsset(name: name) {
      let data = asset.data as CFData
      guard let loaded = CTFontManagerCreateFontDescriptorFromData(data) else {
        throw RuntimeError("Font asset \(name) could not be decoded.")
      }
      descriptors[name] = loaded
      descriptor = loaded
    } else {
      throw RuntimeError(
        "Font asset \(name) is missing from the app's asset catalog. Import the font file and rebuild the app."
      )
    }
    let font = CTFontCreateWithFontDescriptor(descriptor, size, nil)
    return font as NSFont
  }
}
