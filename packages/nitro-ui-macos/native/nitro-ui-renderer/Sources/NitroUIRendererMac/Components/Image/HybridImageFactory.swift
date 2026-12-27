internal import AppKit
internal import CoreGraphics
internal import Foundation
internal import NitroModules
internal import NitroModulesCxx

final class HybridImageFactory: HybridImageFactorySpec {
  static func createBlankImage(
    width: Double,
    height: Double,
    enableAlpha: Bool,
    fill: Color?
  ) throws -> any HybridImageSpec {
    let pixelWidth = try imagePixelDimension(width, name: "Width")
    let pixelHeight = try imagePixelDimension(height, name: "Height")
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let alphaInfo: CGImageAlphaInfo = enableAlpha ? .premultipliedFirst : .noneSkipFirst
    let bitmapInfo = alphaInfo.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
    guard let ctx = CGContext(
      data: nil,
      width: pixelWidth,
      height: pixelHeight,
      bitsPerComponent: 8,
      bytesPerRow: pixelWidth * 4,
      space: colorSpace,
      bitmapInfo: bitmapInfo
    ) else {
      throw RuntimeError("Failed to create blank image CGContext (\(pixelWidth)x\(pixelHeight)).")
    }
    let rect = CGRect(x: 0, y: 0, width: pixelWidth, height: pixelHeight)
    if let fill {
      ctx.setFillColor(fill.toNSColor().cgColor)
      ctx.fill(rect)
    } else if !enableAlpha {
      ctx.setFillColor(NSColor.black.cgColor)
      ctx.fill(rect)
    }
    guard let cg = ctx.makeImage() else {
      throw RuntimeError("Failed to materialize blank CGImage.")
    }
    return try HybridImage(nsImage: NSImage(cgImage: cg, size: NSSize(width: width, height: height)))
  }

  static func createBlankImageAsync(
    width: Double,
    height: Double,
    enableAlpha: Bool,
    fill: Color?
  ) throws -> any Promise<any HybridImageSpec> {
    return .async {
      return try Self.createBlankImage(width: width, height: height, enableAlpha: enableAlpha, fill: fill)
    }
  }

  static func loadFromFile(filePath rawFilePath: String) throws -> any HybridImageSpec {
    let filePath = rawFilePath.normalizedFilePath
    let data = try Data(contentsOf: URL(fileURLWithPath: filePath))
    guard let nsImage = NSImage.decoded(from: data) else {
      throw RuntimeError("Failed to read image from file \"\(filePath)\"!")
    }
    return try HybridImage(nsImage: nsImage)
  }

  static func loadFromFileAsync(filePath: String) throws -> any Promise<any HybridImageSpec> {
    return .async {
      return try Self.loadFromFile(filePath: filePath)
    }
  }

  static func loadFromResources(name: String) throws -> any HybridImageSpec {
    return try loadResource(named: name, displayScale: NSScreen.main?.backingScaleFactor ?? 2)
  }

  static func loadFromResourcesAsync(name: String) throws -> any Promise<any HybridImageSpec> {
    let displayScale = NSScreen.main?.backingScaleFactor ?? 2
    // AppKit looks named images up on the main thread; only data-asset bytes decode in the background.
    guard BundledImage.isDataAsset(name) else {
      let image = Result { try loadResource(named: name, displayScale: displayScale) }
      return .async { try image.get() }
    }
    return .async {
      return try Self.loadResource(named: name, displayScale: displayScale)
    }
  }

  private static func loadResource(named name: String, displayScale: CGFloat) throws -> any HybridImageSpec {
    guard let nsImage = BundledImage.load(named: name, displayScale: displayScale) else {
      throw RuntimeError("Image \"\(name)\" cannot be found in main resource bundle!")
    }
    return try HybridImage(nsImage: nsImage)
  }

  static func hasResource(name: String) throws -> Bool {
    let displayScale = NSScreen.main?.backingScaleFactor ?? 2
    if BundledImage.isDataAsset(name) {
      return BundledImage.dataAsset(named: name, displayScale: displayScale) != nil
    }
    return BundledImage.load(named: name, displayScale: displayScale) != nil
  }

  static func loadFromSymbol(symbolName: String, options: SymbolOptions?) throws -> any HybridImageSpec {
    guard let nsImage = NSImage(systemSymbolName: symbolName, accessibilityDescription: nil) else {
      throw RuntimeError("No Image with the symbol name \"\(symbolName)\" found!")
    }
    let configured = options?.toSymbolConfiguration().flatMap { nsImage.withSymbolConfiguration($0) }
    return try HybridImage(nsImage: configured ?? nsImage)
  }

  static func loadFromRawPixelData(data: RawPixelData, allowGpu _: Bool?) throws -> any HybridImageSpec {
    let nsImage = try NSImage(fromRawPixelData: data)
    return try HybridImage(nsImage: nsImage)
  }

  static func loadFromRawPixelDataAsync(
    data: RawPixelData,
    allowGpu: Bool?
  ) throws -> any Promise<any HybridImageSpec> {
    let maybeBufferCopy = data.buffer.asOwning()
    let newData = RawPixelData(
      buffer: maybeBufferCopy,
      width: data.width,
      height: data.height,
      pixelFormat: data.pixelFormat
    )
    return .async {
      return try Self.loadFromRawPixelData(data: newData, allowGpu: allowGpu)
    }
  }

  static func loadFromEncodedImageData(data: ArrayBuffer) throws -> any HybridImageSpec {
    // The image decodes lazily, after this call returns, so a buffer owned by JS is copied first.
    let encoded = data.toData(copyIfNeeded: true)
    guard let nsImage = NSImage.decoded(from: encoded) else {
      throw RuntimeError("The given ArrayBuffer could not be converted to an NSImage!")
    }
    return try HybridImage(nsImage: nsImage)
  }

  static func loadFromEncodedImageDataAsync(data: ArrayBuffer) throws -> any Promise<any HybridImageSpec> {
    let encoded = data.toData(copyIfNeeded: true)
    return .async {
      guard let nsImage = NSImage.decoded(from: encoded) else {
        throw RuntimeError("The given ArrayBuffer could not be converted to an NSImage!")
      }
      return try HybridImage(nsImage: nsImage)
    }
  }
}
