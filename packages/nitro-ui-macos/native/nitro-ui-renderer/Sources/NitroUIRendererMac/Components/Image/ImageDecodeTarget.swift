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

  @concurrent
  static func decode(_ data: Data, target: Self?, prepare: Bool) async throws -> NSImage {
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
          return NSImage(cgImage: thumbnail, size: NSSize(width: thumbnail.width, height: thumbnail.height))
        }
      }
    }
    guard let image = NSImage.decoded(from: data, prepare: prepare) else {
      throw RuntimeError("The given ArrayBuffer could not be converted to an NSImage!")
    }
    return image
  }
}
