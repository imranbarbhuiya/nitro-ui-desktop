internal import AppKit
internal import CoreGraphics
internal import Foundation
internal import ImageIO
internal import NitroModules
internal import NitroModulesCxx
internal import UniformTypeIdentifiers

private func ceilPixelDimension(_ value: CGFloat) -> CGFloat {
  let rounded = value.rounded()
  if abs(value - rounded) < 0.001 {
    return rounded
  }
  return ceil(value)
}

private func makeBitmapContext(
  width: Int,
  height: Int,
  purpose: String,
  colorSpace: CGColorSpace = CGColorSpaceCreateDeviceRGB()
) throws -> CGContext {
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
    throw RuntimeError("Failed to create CGContext for \(purpose)!")
  }
  return ctx
}

/// The bitmap and point size of an `NSImage`, resolved on the thread that owns the image.
///
/// `NSImage` caches representations when asked for a `CGImage` and may draw through `NSGraphicsContext.current`,
/// so it is not safe to use from a background thread while the main thread displays it. Snapshot first, then do
/// pixel work anywhere: a snapshot only holds an immutable `CGImage`.
struct ImageSnapshot: Sendable {
  let cgImage: CGImage
  let size: NSSize

  init(_ image: NSImage) throws {
    guard let cg = image.nitroCGImage else {
      throw RuntimeError("Failed to get Image's underlying cgImage!")
    }
    cgImage = cg
    size = image.size
  }

  /// Pixels per point.
  private var scale: CGFloat {
    return size.width > 0 ? CGFloat(cgImage.width) / size.width : 1
  }

  /// Draws the bitmap into a new one now, shrunk to `target` when it is smaller, so neither decoding nor scaling
  /// happens on the main thread when the image is displayed.
  func preparedForDisplay(downsamplingTo target: ImageDecodeTarget?) throws -> NSImage {
    let pixelSize = CGSize(width: cgImage.width, height: cgImage.height)
    let factor = target?.downsampleFactor(forPixelSize: pixelSize) ?? 1
    let outputWidth = max(1, Int(ceil(pixelSize.width * factor)))
    let outputHeight = max(1, Int(ceil(pixelSize.height * factor)))
    // Keep the image's own RGB space when a bitmap can be drawn into it; input-only profiles cannot.
    let ownColorSpace = cgImage.colorSpace.flatMap { $0.model == .rgb && $0.supportsOutput ? $0 : nil }
    let ctx = try makeBitmapContext(
      width: outputWidth,
      height: outputHeight,
      purpose: "prepare",
      colorSpace: ownColorSpace ?? CGColorSpaceCreateDeviceRGB()
    )
    ctx.interpolationQuality = .high
    ctx.draw(cgImage, in: CGRect(x: 0, y: 0, width: outputWidth, height: outputHeight))
    guard let prepared = ctx.makeImage() else {
      throw RuntimeError("Failed to materialize the prepared CGImage!")
    }
    return NSImage(cgImage: prepared, size: NSSize(width: CGFloat(outputWidth) / scale, height: CGFloat(outputHeight) / scale))
  }

  func resized(width: Double, height: Double) throws -> NSImage {
    let targetWidth = try imagePixelDimension(width, name: "Width")
    let targetHeight = try imagePixelDimension(height, name: "Height")
    let ctx = try makeBitmapContext(width: targetWidth, height: targetHeight, purpose: "resize")
    ctx.interpolationQuality = .high
    ctx.draw(cgImage, in: CGRect(x: 0, y: 0, width: targetWidth, height: targetHeight))
    guard let resized = ctx.makeImage() else {
      throw RuntimeError("Failed to materialize resized CGImage!")
    }
    return NSImage(cgImage: resized, size: NSSize(width: width, height: height))
  }

  func rotated(degrees: Double) throws -> NSImage {
    guard degrees.isFinite else {
      throw RuntimeError("Rotation degrees must be a finite number! (degrees: \(degrees))")
    }
    let sourceSize = CGSize(width: CGFloat(cgImage.width), height: CGFloat(cgImage.height))
    // Reduce first: sin and cos of a huge angle lose all precision.
    let angleInRadians = CGFloat(degrees.truncatingRemainder(dividingBy: 360) * .pi / 180)
    let rotatedBounds = CGRect(origin: .zero, size: size)
      .applying(CGAffineTransform(rotationAngle: angleInRadians))
    let outputPointSize = CGSize(
      width: max(1, ceilPixelDimension(rotatedBounds.width)),
      height: max(1, ceilPixelDimension(rotatedBounds.height))
    )
    let outputWidth = max(1, Int(ceilPixelDimension(outputPointSize.width * scale)))
    let outputHeight = max(1, Int(ceilPixelDimension(outputPointSize.height * scale)))
    let ctx = try makeBitmapContext(width: outputWidth, height: outputHeight, purpose: "rotate")
    ctx.translateBy(x: CGFloat(outputWidth) / 2, y: CGFloat(outputHeight) / 2)
    // CGContext has +Y upward, so negate angle for clockwise rotation matching UIKit.
    ctx.rotate(by: -angleInRadians)
    let drawRect = CGRect(
      x: -sourceSize.width / 2,
      y: -sourceSize.height / 2,
      width: sourceSize.width,
      height: sourceSize.height
    )
    ctx.draw(cgImage, in: drawRect)
    guard let rotated = ctx.makeImage() else {
      throw RuntimeError("Failed to materialize rotated CGImage!")
    }
    return NSImage(cgImage: rotated, size: outputPointSize)
  }

  func cropped(startX: Double, startY: Double, endX: Double, endY: Double) throws -> NSImage {
    let targetWidth = endX - startX
    let targetHeight = endY - startY
    guard targetWidth > 0 else {
      throw RuntimeError("Width cannot be less than 0! (startX: \(startX) - endX: \(endX) = \(targetWidth))")
    }
    guard targetHeight > 0 else {
      throw RuntimeError("Height cannot be less than 0! (startY: \(startY) - endY: \(endY) = \(targetHeight))")
    }
    let targetRect = CGRect(x: startX, y: startY, width: targetWidth, height: targetHeight)
    guard let cropped = cgImage.cropping(to: targetRect) else {
      throw RuntimeError("Failed to crop CGImage to \(targetRect)!")
    }
    return NSImage(cgImage: cropped, size: NSSize(width: cropped.width, height: cropped.height))
  }

  func mirroredHorizontally() throws -> NSImage {
    let width = cgImage.width
    let height = cgImage.height
    let ctx = try makeBitmapContext(width: width, height: height, purpose: "mirrorHorizontally")
    ctx.translateBy(x: CGFloat(width), y: 0)
    ctx.scaleBy(x: -1, y: 1)
    ctx.draw(cgImage, in: CGRect(x: 0, y: 0, width: width, height: height))
    guard let mirrored = ctx.makeImage() else {
      throw RuntimeError("Failed to materialize mirrored CGImage!")
    }
    return NSImage(cgImage: mirrored, size: size)
  }

  func rendering(_ overlay: ImageSnapshot, x: Double, y: Double, width: Double, height: Double) throws -> NSImage {
    guard x.isFinite, y.isFinite, width.isFinite, height.isFinite else {
      throw RuntimeError("renderInto needs a finite position and size! (x: \(x), y: \(y), width: \(width), height: \(height))")
    }
    let outW = cgImage.width
    let outH = cgImage.height
    let ctx = try makeBitmapContext(width: outW, height: outH, purpose: "renderInto")
    ctx.draw(cgImage, in: CGRect(x: 0, y: 0, width: outW, height: outH))
    // `x`, `y`, `width` and `height` are in points from the top-left; CGContext draws in pixels from the bottom-left.
    ctx.scaleBy(x: scale, y: scale)
    let flippedY = size.height - CGFloat(y) - CGFloat(height)
    ctx.draw(overlay.cgImage, in: CGRect(x: CGFloat(x), y: flippedY, width: CGFloat(width), height: CGFloat(height)))
    guard let result = ctx.makeImage() else {
      throw RuntimeError("Failed to materialize rendered CGImage!")
    }
    return NSImage(cgImage: result, size: size)
  }

  func save(to path: String, format: ImageFormat, quality: Double) throws {
    let data = try encodedData(in: format, quality: CGFloat(quality))
    let url = URL(fileURLWithPath: path.normalizedFilePath)
    let directory = url.deletingLastPathComponent()
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    try data.write(to: url)
  }

  func rawPixelData() throws -> RawPixelData {
    let cg = cgImage
    let width = cg.width
    let height = cg.height
    let bytesPerPixel = 4
    let bytesPerRow = bytesPerPixel * width
    let bitsPerComponent = 8
    let totalBytesSize = width * height * bytesPerPixel

    // Four bytes per pixel can also be CMYK, which no `PixelFormat` describes.
    let is32BitRGB = cg.bitsPerComponent == 8 && cg.bitsPerPixel == 32 && cg.colorSpace?.model == .rgb
      && cg.alphaInfo != .none
    let isTight = cg.bytesPerRow == width * bytesPerPixel
    if is32BitRGB, isTight,
       let cfData = cg.dataProvider?.data,
       CFDataGetLength(cfData) == totalBytesSize,
       let sourceData = CFDataGetBytePtr(cfData) {
      let arrayBuffer = ArrayBuffer.allocate(totalBytesSize)
      memcpy(arrayBuffer.data, sourceData, totalBytesSize)
      return RawPixelData(
        buffer: arrayBuffer,
        width: Double(width),
        height: Double(height),
        pixelFormat: cg.pixelFormat
      )
    }

    let arrayBuffer = ArrayBuffer.allocate(totalBytesSize)
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let bitmapInfo = CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
    guard let ctx = CGContext(
      data: arrayBuffer.data,
      width: width,
      height: height,
      bitsPerComponent: bitsPerComponent,
      bytesPerRow: bytesPerRow,
      space: colorSpace,
      bitmapInfo: bitmapInfo
    ) else {
      throw RuntimeError("Failed to create CGContext for \(width)x\(height) RGBA Image!")
    }
    ctx.draw(cg, in: CGRect(x: 0, y: 0, width: width, height: height))
    return RawPixelData(
      buffer: arrayBuffer,
      width: Double(width),
      height: Double(height),
      pixelFormat: .bgra
    )
  }

  func encodedData(in format: ImageFormat, quality: CGFloat) throws -> Data {
    guard quality.isFinite, quality >= 0, quality <= 100 else {
      throw RuntimeError("Image quality has to be between 0 and 100! (Received: \(quality))")
    }
    let cg = cgImage
    let typeIdentifier: CFString
    switch format {
    case .png:
      typeIdentifier = UTType.png.identifier as CFString
    case .jpg:
      typeIdentifier = UTType.jpeg.identifier as CFString
    case .heic:
      typeIdentifier = UTType.heic.identifier as CFString
    }
    let mutableData = NSMutableData()
    guard let destination = CGImageDestinationCreateWithData(mutableData, typeIdentifier, 1, nil) else {
      throw RuntimeError("Failed to create image encoder for format \(format.stringValue)!")
    }
    var options: [CFString: Any] = [:]
    if format == .jpg || format == .heic {
      options[kCGImageDestinationLossyCompressionQuality] = quality.rounded() / 100.0
    }
    CGImageDestinationAddImage(destination, cg, options as CFDictionary)
    guard CGImageDestinationFinalize(destination) else {
      throw RuntimeError("Failed to encode \(size.width)x\(size.height) Image as \(format.stringValue)!")
    }
    return mutableData as Data
  }

  func encodedImageData(format: ImageFormat, quality: Double) throws -> EncodedImageData {
    let data = try encodedData(in: format, quality: CGFloat(quality))
    let arrayBuffer = try ArrayBuffer.copy(data: data)
    return EncodedImageData(
      buffer: arrayBuffer,
      width: Double(size.width),
      height: Double(size.height),
      imageFormat: format
    )
  }

  func base64(format: ImageFormat, quality: Double) throws -> String {
    let data = try encodedData(in: format, quality: CGFloat(quality))
    return data.base64EncodedString()
  }
}
