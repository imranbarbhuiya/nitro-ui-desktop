internal import AppKit
internal import CoreText
internal import Foundation
internal import NitroModules

enum AssetFonts {
  // The AppKit renderer accesses the font cache on the main thread.
  nonisolated(unsafe) private static var descriptors: [String: CTFontDescriptor] = [:]

  // The labels that show the system font until their expected font is registered.
  nonisolated(unsafe) private static var waiting: [String: NSHashTable<HybridLabel>] = [:]
  // Why an expected font never arrived, reported by every label that uses it.
  nonisolated(unsafe) private static var rejected: [String: String] = [:]

  static func hasFont(name: String) -> Bool {
    return descriptors[name] != nil || NSDataAsset(name: name) != nil
  }

  static func expectFont(name: String) {
    rejected[name] = nil
    if waiting[name] == nil { waiting[name] = NSHashTable<HybridLabel>.weakObjects() }
  }

  static func registerFont(name: String, data: Data) throws {
    guard let descriptor = CTFontManagerCreateFontDescriptorFromData(data as CFData) else {
      throw RuntimeError("Font \(name) could not be decoded.")
    }
    let replaced = descriptors.updateValue(descriptor, forKey: name) != nil
    if replaced {
      LabelStyleCache.invalidate(fontName: name)
    }
    rejected[name] = nil
    updateWaitingLabels(name: name)
  }

  static func rejectFont(name: String, reason: String) {
    rejected[name] = reason
    updateWaitingLabels(name: name)
  }

  /// Returns nil while the font is still downloading, and updates `label` once it arrives.
  static func load(name: String, size: CGFloat, label: HybridLabel) throws -> NSFont? {
    let descriptor: CTFontDescriptor
    if let cached = descriptors[name] {
      descriptor = cached
    } else if let reason = rejected[name] {
      throw RuntimeError(reason)
    } else if let labels = waiting[name] {
      labels.add(label)
      return nil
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

  private static func updateWaitingLabels(name: String) {
    guard let labels = waiting.removeValue(forKey: name) else { return }
    for label in labels.allObjects {
      label.fontSettled()
    }
  }
}
