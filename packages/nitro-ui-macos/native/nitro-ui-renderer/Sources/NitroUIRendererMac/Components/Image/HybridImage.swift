public import AppKit
internal import Foundation
public import NitroModules

public protocol NativeImage {
  var nsImage: NSImage { get }
}

public extension HybridObject where Self: NativeImage {
  var memorySize: Int {
    return nsImage.memorySize
  }
}

// Every method resolves the `NSImage` into an `ImageSnapshot` on the calling thread, and the async variants hand
// only the snapshot to the background.
public extension NativeImage {
  var width: Double { Double(nsImage.size.width) }
  var height: Double { Double(nsImage.size.height) }

  private func snapshot() -> Result<ImageSnapshot, Error> {
    return Result { try ImageSnapshot(nsImage) }
  }

  func toRawPixelData(allowGpu _: Bool?) throws -> RawPixelData {
    return try snapshot().get().rawPixelData()
  }

  func toRawPixelDataAsync(allowGpu _: Bool?) -> any Promise<RawPixelData> {
    let snapshot = snapshot()
    return .async {
      return try snapshot.get().rawPixelData()
    }
  }

  func toEncodedImageData(format: ImageFormat, quality: Double?) throws -> EncodedImageData {
    return try snapshot().get().encodedImageData(format: format, quality: quality ?? 100)
  }

  func toEncodedImageDataAsync(format: ImageFormat, quality: Double?) -> any Promise<EncodedImageData> {
    let snapshot = snapshot()
    let resolvedQuality = quality ?? 100
    return .async {
      return try snapshot.get().encodedImageData(format: format, quality: resolvedQuality)
    }
  }

  func toBase64Async(format: ImageFormat, quality: Double?) -> any Promise<String> {
    let snapshot = snapshot()
    let resolvedQuality = quality ?? 100
    return .parallel(.global(qos: .userInitiated)) {
      return try snapshot.get().base64(format: format, quality: resolvedQuality)
    }
  }

  func resize(width: Double, height: Double) throws -> any HybridImageSpec {
    return try HybridImage(nsImage: snapshot().get().resized(width: width, height: height))
  }

  func resizeAsync(width: Double, height: Double) -> any Promise<any HybridImageSpec> {
    let snapshot = snapshot()
    return .async {
      return try HybridImage(nsImage: snapshot.get().resized(width: width, height: height))
    }
  }

  func rotate(degrees: Double, allowFastFlagRotation _: Bool?) throws -> any HybridImageSpec {
    return try HybridImage(nsImage: snapshot().get().rotated(degrees: degrees))
  }

  func rotateAsync(degrees: Double, allowFastFlagRotation _: Bool?) -> any Promise<any HybridImageSpec> {
    let snapshot = snapshot()
    return .async {
      return try HybridImage(nsImage: snapshot.get().rotated(degrees: degrees))
    }
  }

  func crop(startX: Double, startY: Double, endX: Double, endY: Double) throws -> any HybridImageSpec {
    return try HybridImage(nsImage: snapshot().get().cropped(startX: startX, startY: startY, endX: endX, endY: endY))
  }

  func cropAsync(startX: Double, startY: Double, endX: Double, endY: Double) -> any Promise<any HybridImageSpec> {
    let snapshot = snapshot()
    return .async {
      return try HybridImage(nsImage: snapshot.get().cropped(startX: startX, startY: startY, endX: endX, endY: endY))
    }
  }

  func mirrorHorizontally() throws -> any HybridImageSpec {
    return try HybridImage(nsImage: snapshot().get().mirroredHorizontally())
  }

  func mirrorHorizontallyAsync() -> any Promise<any HybridImageSpec> {
    let snapshot = snapshot()
    return .async {
      return try HybridImage(nsImage: snapshot.get().mirroredHorizontally())
    }
  }

  func saveToFileAsync(path: String, format: ImageFormat, quality: Double?) -> any Promise<Void> {
    let snapshot = snapshot()
    return .async(.utility) {
      try snapshot.get().save(to: path, format: format, quality: quality ?? 100.0)
    }
  }

  func saveToTemporaryFileAsync(format: ImageFormat, quality: Double?) -> any Promise<String> {
    let snapshot = snapshot()
    return .async(.utility) {
      let tempDirectory = FileManager.default.temporaryDirectory
      let fileName = "\(UUID().uuidString).\(format.stringValue)"
      let file = tempDirectory.appendingPathComponent(fileName)
      try snapshot.get().save(to: file.path, format: format, quality: quality ?? 100.0)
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
    let overlay = try ImageSnapshot(newImage.nsImage)
    return try HybridImage(nsImage: snapshot().get().rendering(overlay, x: x, y: y, width: width, height: height))
  }

  func renderIntoAsync(
    image newImage: any HybridImageSpec,
    x: Double,
    y: Double,
    width: Double,
    height: Double
  ) -> any Promise<any HybridImageSpec> {
    let snapshot = snapshot()
    let overlay = Result { try ImageSnapshot(newImage.nsImage) }
    return .async {
      let rendered = try snapshot.get().rendering(overlay.get(), x: x, y: y, width: width, height: height)
      return try HybridImage(nsImage: rendered)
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
