public import AppKit
internal import CoreGraphics
internal import Foundation
public import NitroModules

private func ceilPixelDimension(_ value: CGFloat) -> CGFloat {
  let rounded = value.rounded()
  if abs(value - rounded) < 0.001 {
    return rounded
  }
  return ceil(value)
}

public protocol NativeImage {
  var nsImage: NSImage { get }
}

public extension HybridObject where Self: NativeImage {
  var memorySize: Int {
    return nsImage.memorySize
  }
}

public extension NativeImage {
  var width: Double { Double(nsImage.size.width) }
  var height: Double { Double(nsImage.size.height) }

  func toRawPixelData(allowGpu _: Bool?) throws -> RawPixelData {
    return try nsImage.toRawPixelData()
  }

  func toRawPixelDataAsync(allowGpu: Bool?) -> any Promise<RawPixelData> {
    let image = nsImage
    return .async {
      return try image.toRawPixelData()
    }
  }

  func toEncodedImageData(format: ImageFormat, quality: Double?) throws -> EncodedImageData {
    return try nsImage.toEncodedImageData(format: format, quality: quality ?? 100)
  }

  func toEncodedImageDataAsync(format: ImageFormat, quality: Double?) -> any Promise<EncodedImageData> {
    let image = nsImage
    let resolvedQuality = quality ?? 100
    return .async {
      return try image.toEncodedImageData(format: format, quality: resolvedQuality)
    }
  }

  func toBase64Async(format: ImageFormat, quality: Double?) -> any Promise<String> {
    let image = nsImage
    let resolvedQuality = quality ?? 100
    return .parallel(.global(qos: .userInitiated)) {
      return try image.toBase64(format: format, quality: resolvedQuality)
    }
  }

  func resize(width: Double, height: Double) throws -> any HybridImageSpec {
    let targetWidth = try imagePixelDimension(width, name: "Width")
    let targetHeight = try imagePixelDimension(height, name: "Height")
    guard let cg = nsImage.nitroCGImage else {
      throw RuntimeError("This image does not have an underlying CGImage!")
    }
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let bitmapInfo = CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
    guard let ctx = CGContext(
      data: nil,
      width: targetWidth,
      height: targetHeight,
      bitsPerComponent: 8,
      bytesPerRow: targetWidth * 4,
      space: colorSpace,
      bitmapInfo: bitmapInfo
    ) else {
      throw RuntimeError("Failed to create CGContext for resize!")
    }
    ctx.interpolationQuality = .high
    ctx.draw(cg, in: CGRect(x: 0, y: 0, width: targetWidth, height: targetHeight))
    guard let resized = ctx.makeImage() else {
      throw RuntimeError("Failed to materialize resized CGImage!")
    }
    return try HybridImage(nsImage: NSImage(cgImage: resized, size: NSSize(width: width, height: height)))
  }

  func resizeAsync(width: Double, height: Double) -> any Promise<any HybridImageSpec> {
    return .async {
      return try self.resize(width: width, height: height)
    }
  }

  func rotate(degrees: Double, allowFastFlagRotation _: Bool?) throws -> any HybridImageSpec {
    guard degrees.isFinite else {
      throw RuntimeError("Rotation degrees must be a finite number! (degrees: \(degrees))")
    }
    guard let cg = nsImage.nitroCGImage else {
      throw RuntimeError("This image does not have an underlying CGImage!")
    }
    let pointSize = nsImage.size
    let scale = pixelScale(of: cg)
    let sourceSize = CGSize(width: CGFloat(cg.width), height: CGFloat(cg.height))
    let angleInRadians = CGFloat(degrees * .pi / 180)
    let rotatedBounds = CGRect(origin: .zero, size: pointSize)
      .applying(CGAffineTransform(rotationAngle: angleInRadians))
    let outputPointSize = CGSize(
      width: max(1, ceilPixelDimension(rotatedBounds.width)),
      height: max(1, ceilPixelDimension(rotatedBounds.height))
    )
    let outputWidth = max(1, Int(ceilPixelDimension(outputPointSize.width * scale)))
    let outputHeight = max(1, Int(ceilPixelDimension(outputPointSize.height * scale)))
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let bitmapInfo = CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
    guard let ctx = CGContext(
      data: nil,
      width: outputWidth,
      height: outputHeight,
      bitsPerComponent: 8,
      bytesPerRow: outputWidth * 4,
      space: colorSpace,
      bitmapInfo: bitmapInfo
    ) else {
      throw RuntimeError("Failed to create CGContext for rotate!")
    }
    ctx.translateBy(x: CGFloat(outputWidth) / 2, y: CGFloat(outputHeight) / 2)
    // CGContext has +Y upward, so negate angle for clockwise rotation matching UIKit.
    ctx.rotate(by: -angleInRadians)
    let drawRect = CGRect(
      x: -sourceSize.width / 2,
      y: -sourceSize.height / 2,
      width: sourceSize.width,
      height: sourceSize.height
    )
    ctx.draw(cg, in: drawRect)
    guard let rotated = ctx.makeImage() else {
      throw RuntimeError("Failed to materialize rotated CGImage!")
    }
    return try HybridImage(nsImage: NSImage(cgImage: rotated, size: outputPointSize))
  }

  func rotateAsync(degrees: Double, allowFastFlagRotation: Bool?) -> any Promise<any HybridImageSpec> {
    return .async {
      return try self.rotate(degrees: degrees, allowFastFlagRotation: allowFastFlagRotation)
    }
  }

  func crop(startX: Double, startY: Double, endX: Double, endY: Double) throws -> any HybridImageSpec {
    let targetWidth = endX - startX
    let targetHeight = endY - startY
    guard targetWidth > 0 else {
      throw RuntimeError("Width cannot be less than 0! (startX: \(startX) - endX: \(endX) = \(targetWidth))")
    }
    guard targetHeight > 0 else {
      throw RuntimeError("Height cannot be less than 0! (startY: \(startY) - endY: \(endY) = \(targetHeight))")
    }
    guard let cg = nsImage.nitroCGImage else {
      throw RuntimeError("This image does not have an underlying .cgImage!")
    }
    let targetRect = CGRect(x: startX, y: startY, width: targetWidth, height: targetHeight)
    guard let cropped = cg.cropping(to: targetRect) else {
      throw RuntimeError("Failed to crop CGImage to \(targetRect)!")
    }
    return try HybridImage(nsImage: NSImage(cgImage: cropped, size: NSSize(width: cropped.width, height: cropped.height)))
  }

  func cropAsync(startX: Double, startY: Double, endX: Double, endY: Double) -> any Promise<any HybridImageSpec> {
    return .async {
      return try self.crop(startX: startX, startY: startY, endX: endX, endY: endY)
    }
  }

  func mirrorHorizontally() throws -> any HybridImageSpec {
    guard let cg = nsImage.nitroCGImage else {
      throw RuntimeError("This image does not have an underlying CGImage!")
    }
    let width = cg.width
    let height = cg.height
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let bitmapInfo = CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
    guard let ctx = CGContext(
      data: nil,
      width: width,
      height: height,
      bitsPerComponent: 8,
      bytesPerRow: width * 4,
      space: colorSpace,
      bitmapInfo: bitmapInfo
    ) else {
      throw RuntimeError("Failed to create CGContext for mirrorHorizontally!")
    }
    ctx.translateBy(x: CGFloat(width), y: 0)
    ctx.scaleBy(x: -1, y: 1)
    ctx.draw(cg, in: CGRect(x: 0, y: 0, width: width, height: height))
    guard let mirrored = ctx.makeImage() else {
      throw RuntimeError("Failed to materialize mirrored CGImage!")
    }
    return try HybridImage(nsImage: NSImage(cgImage: mirrored, size: nsImage.size))
  }

  func mirrorHorizontallyAsync() -> any Promise<any HybridImageSpec> {
    return .async {
      return try self.mirrorHorizontally()
    }
  }

  /// Pixels per point of `cg`, the bitmap behind `nsImage`.
  private func pixelScale(of cg: CGImage) -> CGFloat {
    let pointWidth = nsImage.size.width
    guard pointWidth > 0 else { return 1 }
    return CGFloat(cg.width) / pointWidth
  }

  private func saveImage(to path: String, format: ImageFormat, quality: Double) throws {
    let data = try nsImage.getData(in: format, quality: CGFloat(quality))
    let url = URL(fileURLWithPath: path.normalizedFilePath)
    let directory = url.deletingLastPathComponent()
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    try data.write(to: url)
  }

  func saveToFileAsync(path: String, format: ImageFormat, quality: Double?) -> any Promise<Void> {
    return .async(.utility) {
      try self.saveImage(to: path, format: format, quality: quality ?? 100.0)
    }
  }

  func saveToTemporaryFileAsync(format: ImageFormat, quality: Double?) -> any Promise<String> {
    return .async(.utility) {
      let tempDirectory = FileManager.default.temporaryDirectory
      let fileName = "\(UUID().uuidString).\(format.stringValue)"
      let file = tempDirectory.appendingPathComponent(fileName)
      try self.saveImage(to: file.path, format: format, quality: quality ?? 100.0)
      return file.path
    }
  }

  func renderInto(
    image newImage: any HybridImageSpec,
    x: Double,
    y: Double,
    width: Double,
    height: Double
  ) throws -> any HybridImageSpec {
    guard x.isFinite, y.isFinite, width.isFinite, height.isFinite else {
      throw RuntimeError("renderInto needs a finite position and size! (x: \(x), y: \(y), width: \(width), height: \(height))")
    }
    guard let baseCG = nsImage.nitroCGImage, let overlayCG = newImage.nsImage.nitroCGImage else {
      throw RuntimeError("Both images must have an underlying CGImage for renderInto!")
    }
    let outW = baseCG.width
    let outH = baseCG.height
    let pointSize = nsImage.size
    let scale = pixelScale(of: baseCG)
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let bitmapInfo = CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
    guard let ctx = CGContext(
      data: nil,
      width: outW,
      height: outH,
      bitsPerComponent: 8,
      bytesPerRow: outW * 4,
      space: colorSpace,
      bitmapInfo: bitmapInfo
    ) else {
      throw RuntimeError("Failed to create CGContext for renderInto!")
    }
    ctx.draw(baseCG, in: CGRect(x: 0, y: 0, width: outW, height: outH))
    // `x`, `y`, `width` and `height` are in points from the top-left; CGContext draws in pixels from the bottom-left.
    ctx.scaleBy(x: scale, y: scale)
    let flippedY = pointSize.height - CGFloat(y) - CGFloat(height)
    ctx.draw(overlayCG, in: CGRect(x: CGFloat(x), y: flippedY, width: CGFloat(width), height: CGFloat(height)))
    guard let result = ctx.makeImage() else {
      throw RuntimeError("Failed to materialize rendered CGImage!")
    }
    return try HybridImage(nsImage: NSImage(cgImage: result, size: pointSize))
  }

  func renderIntoAsync(
    image newImage: any HybridImageSpec,
    x: Double,
    y: Double,
    width: Double,
    height: Double
  ) -> any Promise<any HybridImageSpec> {
    return .async {
      return try self.renderInto(image: newImage, x: x, y: y, width: width, height: height)
    }
  }
}

public final class HybridImage: HybridImageSpec {
  public let nsImage: NSImage

  public init(nsImage: NSImage) throws {
    self.nsImage = nsImage
    try super.init()
  }
}
