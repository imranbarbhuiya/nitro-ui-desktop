internal import AppKit
internal import CoreGraphics
internal import Foundation
internal import ImageIO
internal import NitroModules

struct ImageDecodeTarget: Equatable {
  let width: CGFloat
  let height: CGFloat
  let contain: Bool

  private func scale(for size: CGSize) -> CGFloat {
    let horizontal = width / size.width
    let vertical = height / size.height
    return contain ? min(horizontal, vertical) : max(horizontal, vertical)
  }

  /// The factor that shrinks an image of `pixelSize` to this target, or `nil` when it is already small enough.
  func downsampleFactor(forPixelSize pixelSize: CGSize) -> CGFloat? {
    guard pixelSize.width > 0, pixelSize.height > 0 else { return nil }
    let factor = scale(for: pixelSize)
    return factor < 1 ? factor : nil
  }

  /// Decodes `data`, exported at `scale` pixels per point, downsampled to `target` when it is smaller.
  @concurrent
  static func decode(_ data: Data, target: Self?, prepare: Bool, scale: CGFloat = 1) async throws -> NSImage {
    if let target {
      let options = [kCGImageSourceShouldCache: false] as CFDictionary
      if let source = CGImageSourceCreateWithData(data as CFData, options),
         CGImageSourceGetCount(source) == 1,
         let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, options) as? [CFString: Any],
         let width = properties[kCGImagePropertyPixelWidth] as? CGFloat,
         let height = properties[kCGImagePropertyPixelHeight] as? CGFloat,
         width > 0, height > 0 {
        let orientation = properties[kCGImagePropertyOrientation] as? Int ?? 1
        let rotated = (5...8).contains(orientation)
        let size = rotated ? CGSize(width: height, height: width) : CGSize(width: width, height: height)
        let factor = target.scale(for: size)
        if factor < 1 {
          let longestSide = max(width, height)
          let thumbOptions: [CFString: Any] = [
            kCGImageSourceThumbnailMaxPixelSize: ceil(longestSide * factor),
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: prepare,
          ]
          guard let thumbnail = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbOptions as CFDictionary) else {
            throw RuntimeError("Could not decode the image at the requested size.")
          }
          let pointSize = NSSize(
            width: CGFloat(thumbnail.width) / max(1, scale),
            height: CGFloat(thumbnail.height) / max(1, scale)
          )
          return NSImage(cgImage: thumbnail, size: pointSize)
        }
      }
    }
    guard let image = NSImage.decoded(from: data, scale: scale, prepare: prepare) else {
      throw RuntimeError("The given ArrayBuffer could not be converted to an NSImage!")
    }
    return image
  }
}
