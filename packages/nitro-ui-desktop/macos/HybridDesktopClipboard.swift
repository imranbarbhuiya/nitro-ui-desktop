internal import AppKit
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer

final class HybridDesktopClipboard: HybridNativeDesktopClipboardSpec {
  /// Pasteboards shared with the system and other apps, which must never be released.
  private static let systemPasteboards: Set<NSPasteboard.Name> = [.general, .find, .font, .ruler, .drag]

  private let pasteboard: NSPasteboard

  init(pasteboardName: String?) throws {
    if let pasteboardName, !pasteboardName.isEmpty {
      self.pasteboard = NSPasteboard(name: NSPasteboard.Name(pasteboardName))
    } else {
      self.pasteboard = .general
    }
    try super.init()
  }

  var changeCount: Double {
    Double(pasteboard.changeCount)
  }

  func getText() throws -> String? {
    return pasteboard.string(forType: .string)
  }

  func setText(text: String) throws {
    pasteboard.clearContents()
    guard pasteboard.setString(text, forType: .string) else {
      throw RuntimeError("Failed to write text to clipboard.")
    }
  }

  func getHtml() throws -> String? {
    return pasteboard.string(forType: .html)
  }

  func setHtml(html: String, fallbackText: String?) throws {
    pasteboard.clearContents()
    guard pasteboard.setString(html, forType: .html) else {
      throw RuntimeError("Failed to write HTML to clipboard.")
    }
    if let fallbackText, !pasteboard.setString(fallbackText, forType: .string) {
      throw RuntimeError("Failed to write text to clipboard.")
    }
  }

  func getImage() throws -> (any HybridImageSpec)? {
    if let pngData = pasteboard.data(forType: .png), let nsImage = NSImage(data: pngData) {
      return try HybridImage(nsImage: nsImage)
    }
    if let tiffData = pasteboard.data(forType: .tiff), let nsImage = NSImage(data: tiffData) {
      return try HybridImage(nsImage: nsImage)
    }
    if let objects = pasteboard.readObjects(forClasses: [NSImage.self], options: nil) as? [NSImage],
       let first = objects.first {
      return try HybridImage(nsImage: first)
    }
    return nil
  }

  func setImage(image: any HybridImageSpec) throws {
    pasteboard.clearContents()
    if let tiffData = image.nsImage.tiffRepresentation,
       let rep = NSBitmapImageRep(data: tiffData),
       let pngData = rep.representation(using: .png, properties: [:]) {
      guard pasteboard.setData(pngData, forType: .png), pasteboard.setData(tiffData, forType: .tiff) else {
        throw RuntimeError("Failed to write image to clipboard.")
      }
      return
    }
    guard pasteboard.writeObjects([image.nsImage]) else {
      throw RuntimeError("Failed to write image to clipboard.")
    }
  }

  func getFiles() throws -> [String] {
    let options: [NSPasteboard.ReadingOptionKey: Any] = [
      .urlReadingFileURLsOnly: true,
    ]
    guard let urls = pasteboard.readObjects(forClasses: [NSURL.self], options: options) as? [URL] else {
      return []
    }
    return urls.map(\.path)
  }

  func setFiles(paths: [String]) throws {
    pasteboard.clearContents()
    let urls = paths.map { URL(fileURLWithPath: $0) as NSURL }
    guard pasteboard.writeObjects(urls) else {
      throw RuntimeError("Failed to write file URLs to clipboard.")
    }
  }

  func clear() throws {
    pasteboard.clearContents()
  }

  func release() throws {
    guard !Self.systemPasteboards.contains(pasteboard.name) else {
      throw RuntimeError("'\(pasteboard.name.rawValue)' is a system pasteboard and cannot be released.")
    }
    pasteboard.releaseGlobally()
  }
}
