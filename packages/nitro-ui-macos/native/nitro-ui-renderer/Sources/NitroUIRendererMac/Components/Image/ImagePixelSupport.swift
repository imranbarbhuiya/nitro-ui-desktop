internal import AppKit
internal import CoreGraphics
internal import Foundation
internal import ImageIO
internal import NitroModules
internal import NitroModulesCxx

extension String {
  var normalizedFilePath: String {
    guard hasPrefix("file://") else {
      return self
    }
    if let url = URL(string: self), url.isFileURL, !url.path.isEmpty {
      return url.path
    }
    return String(dropFirst("file://".count))
  }
}

/// The largest width or height, in pixels or points, accepted from JS for a new bitmap.
private let maxImageDimension: Double = 16_777_216

/// Converts a width or height passed from JS into a pixel count, rejecting values that are not finite, not
/// positive, or too large to allocate.
func imagePixelDimension(_ value: Double, name: String) throws -> Int {
  guard value.isFinite, value > 0, value <= maxImageDimension else {
    throw RuntimeError("\(name) must be a finite number between 0 and \(Int(maxImageDimension))! (\(name): \(value))")
  }
  return max(1, Int(ceil(value)))
}

extension Color {
  func toNSColor() -> NSColor {
    return NSColor(srgbRed: CGFloat(r), green: CGFloat(g), blue: CGFloat(b), alpha: CGFloat(a ?? 1))
  }
}

extension CGImage {
  private var isLittleEndian: Bool {
    switch byteOrderInfo {
    case .orderDefault, .order16Big, .order32Big:
      return false
    case .order16Little, .order32Little:
      return true
    case .orderMask:
      fatalError(".orderMask is an unknown value for endianness!")
    @unknown default:
      fatalError("CGImage has unknown .byteOrderInfo!")
    }
  }

  var pixelFormat: PixelFormat {
    guard bitsPerComponent == 8, bitsPerPixel == 32 else {
      return .unknown
    }
    switch alphaInfo {
    case .premultipliedFirst, .first, .noneSkipFirst:
      return isLittleEndian ? .bgra : .argb
    case .premultipliedLast, .last, .noneSkipLast:
      return isLittleEndian ? .abgr : .rgba
    case .none:
      return isLittleEndian ? .bgr : .rgb
    default:
      return .unknown
    }
  }
}

extension CGBitmapInfo {
  init(pixelFormat: PixelFormat) throws {
    let alphaFirst = CGImageAlphaInfo.premultipliedFirst.rawValue
    let alphaLast = CGImageAlphaInfo.premultipliedLast.rawValue
    let noneFirst = CGImageAlphaInfo.noneSkipFirst.rawValue
    let noneLast = CGImageAlphaInfo.noneSkipLast.rawValue
    let o32L = CGBitmapInfo.byteOrder32Little.rawValue
    let o32B = CGBitmapInfo.byteOrder32Big.rawValue

    switch pixelFormat {
    case .argb: self.init(rawValue: alphaFirst | o32B)
    case .bgra: self.init(rawValue: alphaFirst | o32L)
    case .abgr: self.init(rawValue: alphaLast | o32L)
    case .rgba: self.init(rawValue: alphaLast | o32B)
    case .xrgb: self.init(rawValue: noneFirst | o32B)
    case .bgrx: self.init(rawValue: noneFirst | o32L)
    case .xbgr: self.init(rawValue: noneLast | o32L)
    case .rgbx: self.init(rawValue: noneLast | o32B)
    case .rgb: self.init(rawValue: CGImageAlphaInfo.none.rawValue)
    case .bgr:
      throw RuntimeError("Core Graphics does not support 24-bit BGR - expand the data to BGRX first!")
    case .unknown:
      throw RuntimeError("Cannot initialize CGBitmapInfo with .unknown PixelFormat!")
    }
  }
}

private func expandBGRToBGRX(_ bgr: ArrayBuffer, width: Int, height: Int) throws -> ArrayBuffer {
  let pixelCount = width * height
  guard bgr.size >= pixelCount * 3 else {
    throw RuntimeError("BGR buffer is too small! (Size: \(bgr.size), Expected: \(pixelCount * 3))")
  }
  guard let source = bgr.data else {
    throw RuntimeError("Cannot expand BGR pixel data from an ArrayBuffer without a data pointer!")
  }
  let bgrx = ArrayBuffer.allocate(pixelCount * 4)
  guard let destination = bgrx.data else {
    throw RuntimeError("Cannot write BGRX pixel data to an ArrayBuffer without a data pointer!")
  }
  for i in 0 ..< pixelCount {
    destination[i * 4] = source[i * 3]
    destination[i * 4 + 1] = source[i * 3 + 1]
    destination[i * 4 + 2] = source[i * 3 + 2]
    destination[i * 4 + 3] = 0xFF
  }
  return bgrx
}

extension CGDataProvider {
  static func fromArrayBuffer(_ arrayBuffer: ArrayBuffer) throws -> CGDataProvider {
    guard arrayBuffer.isOwner else {
      throw RuntimeError(
        "Cannot create CGDataProvider from a non-owning ArrayBuffer! Copy the buffer first to make it owning."
      )
    }
    guard let data = arrayBuffer.data else {
      throw RuntimeError("Cannot create CGDataProvider from an ArrayBuffer without a data pointer!")
    }

    final class ArrayBufferHolder {
      let arrayBuffer: ArrayBuffer
      init(arrayBuffer: ArrayBuffer) {
        self.arrayBuffer = arrayBuffer
      }
    }
    let holder = ArrayBufferHolder(arrayBuffer: arrayBuffer)
    let provider = CGDataProvider(
      dataInfo: Unmanaged.passRetained(holder).toOpaque(),
      data: data,
      size: arrayBuffer.size
    ) { info, _, _ in
      guard let info else {
        fatalError("CGDataProvider releaseFunc called without a pointer to our ArrayBufferHolder!")
      }
      _ = Unmanaged<ArrayBufferHolder>.fromOpaque(info).takeRetainedValue()
    }
    guard let provider else {
      throw RuntimeError("Failed to create CGDataProvider from ArrayBuffer! (Size: \(arrayBuffer.size))")
    }
    return provider
  }
}

extension NSImage {
  /// Whether the image is one raster bitmap with nothing AppKit resolves at draw time (appearance or scale
  /// variants, vectors, symbols, template tinting), so it can be redrawn into a new bitmap off the main thread.
  /// `NSImage(cgImage:size:)` wraps its bitmap in AppKit's private CGImage snapshot representation.
  var isPlainBitmap: Bool {
    guard !isTemplate, representations.count == 1, let representation = representations.first else { return false }
    return representation is NSBitmapImageRep || NSStringFromClass(type(of: representation)) == "NSCGImageSnapshotRep"
  }

  var nitroCGImage: CGImage? {
    var rect = NSRect(origin: .zero, size: size)
    if let cg = cgImage(forProposedRect: &rect, context: nil, hints: nil) {
      return cg
    }
    let width = Int(ceil(size.width))
    let height = Int(ceil(size.height))
    guard width > 0, height > 0 else { return nil }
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
      return nil
    }
    let graphicsContext = NSGraphicsContext(cgContext: ctx, flipped: false)
    let previous = NSGraphicsContext.current
    NSGraphicsContext.current = graphicsContext
    draw(in: NSRect(origin: .zero, size: CGSize(width: width, height: height)))
    NSGraphicsContext.current = previous
    return ctx.makeImage()
  }

  var memorySize: Int {
    guard let cg = nitroCGImage else {
      return Int(size.width * size.height) * 4
    }
    return cg.bytesPerRow * cg.height
  }

  convenience init(fromRawPixelData data: RawPixelData) throws {
    guard data.width.isFinite, data.height.isFinite, data.width >= 1, data.height >= 1,
          data.width <= maxImageDimension, data.height <= maxImageDimension else {
      throw RuntimeError("RawPixelData width and height must be positive! (\(data.width)x\(data.height))")
    }
    let width = Int(data.width)
    let height = Int(data.height)
    let bitsPerComponent = 8
    var buffer = data.buffer.asOwning()
    var pixelFormat = data.pixelFormat
    if pixelFormat == .bgr {
      buffer = try expandBGRToBGRX(buffer, width: width, height: height)
      pixelFormat = .bgrx
    }
    let bytesPerPixel = pixelFormat == .rgb ? 3 : 4
    let bytesPerRow = width * bytesPerPixel
    let dataProvider = try CGDataProvider.fromArrayBuffer(buffer)
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let bitmapInfo = try CGBitmapInfo(pixelFormat: pixelFormat)

    guard let cg = CGImage(
      width: width,
      height: height,
      bitsPerComponent: bitsPerComponent,
      bitsPerPixel: bitsPerComponent * bytesPerPixel,
      bytesPerRow: bytesPerRow,
      space: colorSpace,
      bitmapInfo: bitmapInfo,
      provider: dataProvider,
      decode: nil,
      shouldInterpolate: false,
      intent: .defaultIntent
    ) else {
      throw RuntimeError(
        "Failed to create CGImage from the given RawPixelData! (Size: \(data.buffer.size), Format: \(data.pixelFormat))"
      )
    }
    self.init(cgImage: cg, size: NSSize(width: width, height: height))
  }

  func tintedCGImage(with color: NSColor) -> CGImage? {
    guard let cg = nitroCGImage else { return nil }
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
      return nil
    }
    let rect = CGRect(x: 0, y: 0, width: width, height: height)
    ctx.clip(to: rect, mask: cg)
    ctx.setFillColor(color.cgColor)
    ctx.fill(rect)
    return ctx.makeImage()
  }

  /// Decodes the first frame of `data` upright, applying its EXIF orientation. With `prepare`, the pixels are
  /// decoded now instead of when the image is first drawn.
  static func decoded(from data: Data, scale: CGFloat = 1, prepare: Bool = false) -> NSImage? {
    if let cg = uprightImage(from: data, prepare: prepare) {
      let pointSize = NSSize(
        width: CGFloat(cg.width) / max(1, scale),
        height: CGFloat(cg.height) / max(1, scale)
      )
      return NSImage(cgImage: cg, size: pointSize)
    }
    return NSImage(data: data)
  }

  private static func uprightImage(from data: Data, prepare: Bool) -> CGImage? {
    guard let propertiesSource = CGImageSourceCreateWithData(data as CFData, nil),
          CGImageSourceGetCount(propertiesSource) > 0 else { return nil }
    // With `prepare`, the image comes from a second source: once a source has returned an image's properties,
    // Image I/O ignores kCGImageSourceShouldCacheImmediately for that image and decodes it on first draw instead.
    guard let source = prepare ? CGImageSourceCreateWithData(data as CFData, nil) : propertiesSource else {
      return nil
    }
    let properties = CGImageSourceCopyPropertiesAtIndex(propertiesSource, 0, nil) as? [CFString: Any]
    let orientation = properties?[kCGImagePropertyOrientation] as? Int ?? 1
    if orientation != 1,
       let width = properties?[kCGImagePropertyPixelWidth] as? CGFloat,
       let height = properties?[kCGImagePropertyPixelHeight] as? CGFloat {
      // Image I/O applies the orientation only when it creates a thumbnail; ask for one at full size.
      let options: [CFString: Any] = [
        kCGImageSourceThumbnailMaxPixelSize: max(width, height),
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceShouldCacheImmediately: prepare,
      ]
      return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    }
    let options = [kCGImageSourceShouldCacheImmediately: prepare] as CFDictionary
    return CGImageSourceCreateImageAtIndex(source, 0, options)
  }
}
