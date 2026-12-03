internal import AppKit
internal import CoreGraphics
internal import NitroModules
internal import QuartzCore
internal import SwiftUI

/// Keeps content clipping inside the layer that paints the shadow.
protocol ShadowContentHost: FlippedView {
  var styledContent: FlippedView { get }
}

func transferShadowContentStyle(from source: FlippedView, to destination: FlippedView) {
  let fromLayer = source.ensureLayer()
  let toLayer = destination.ensureLayer()
  NitroAnimationContext.performWithoutImplicitAnimations {
    toLayer.cornerRadius = fromLayer.cornerRadius
    toLayer.cornerCurve = fromLayer.cornerCurve
    toLayer.maskedCorners = fromLayer.maskedCorners
    toLayer.borderWidth = fromLayer.borderWidth
    destination.nitroBorderColor = source.nitroBorderColor
    toLayer.masksToBounds = fromLayer.masksToBounds
    fromLayer.cornerRadius = 0
    fromLayer.borderWidth = 0
    source.nitroBorderColor = nil
    fromLayer.masksToBounds = false
  }
}

func resolvedShadowColor(_ value: Double) throws -> CGColor {
  guard let rgba = UInt32(exactly: value) else {
    throw RuntimeError("Shadow colors must be unsigned 0xRRGGBBAA integers.")
  }
  return NSColor(rgba: rgba).cgColor
}

struct BoxShadowGeometry: Equatable {
  let bounds: CGRect
  let borderWidth: CGFloat
  let cornerRadius: CGFloat
  let maskedCorners: CACornerMask
  let cornerCurve: CALayerCornerCurve
  let displayScale: CGFloat
  let opaqueFill: Bool

  init(bounds: CGRect, layer: CALayer, displayScale: CGFloat, opaqueFill: Bool) {
    self.bounds = bounds
    borderWidth = layer.borderWidth
    cornerRadius = layer.cornerRadius
    maskedCorners = layer.maskedCorners
    cornerCurve = layer.cornerCurve
    self.displayScale = max(displayScale, 1)
    self.opaqueFill = opaqueFill
  }
}

private struct RectCornerSet: OptionSet {
  let rawValue: Int
  static let topLeft = RectCornerSet(rawValue: 1 << 0)
  static let topRight = RectCornerSet(rawValue: 1 << 1)
  static let bottomLeft = RectCornerSet(rawValue: 1 << 2)
  static let bottomRight = RectCornerSet(rawValue: 1 << 3)
}

final class NativeBoxShadow {
  let layer = CALayer()
  private(set) var options: BoxShadowOptions
  private var color: CGColor

  init(options: BoxShadowOptions) throws {
    guard options.offsetX.isFinite, options.offsetY.isFinite, options.spreadDistance.isFinite,
          options.blurRadius.isFinite, options.blurRadius >= 0 else {
      throw RuntimeError("Box shadows require finite lengths and a nonnegative blur radius.")
    }
    self.color = try resolvedShadowColor(options.color)
    self.options = options
    // Non-flipped layer so the rasterized Retina CGImage renders upright.
    layer.isGeometryFlipped = false
    layer.contentsGravity = .resize
  }

  func updateOptions(_ nextOptions: BoxShadowOptions) throws {
    guard nextOptions.offsetX.isFinite, nextOptions.offsetY.isFinite, nextOptions.spreadDistance.isFinite,
          nextOptions.blurRadius.isFinite, nextOptions.blurRadius >= 0 else {
      throw RuntimeError("Box shadows require finite lengths and a nonnegative blur radius.")
    }
    self.color = try resolvedShadowColor(nextOptions.color)
    self.options = nextOptions
  }

  func update(_ content: BoxShadowGeometry) {
    let box = content.bounds
    let inset = options.inset
    let border = inset ? content.borderWidth : 0
    let edge = box.insetBy(dx: border, dy: border)
    guard !edge.isNull, !edge.isEmpty else {
      layer.isHidden = true
      layer.contents = nil
      layer.shadowPath = nil
      layer.shadowOpacity = 0
      return
    }

    let spread = CGFloat(inset ? -options.spreadDistance : options.spreadDistance)
    let expanded = edge.insetBy(dx: -spread, dy: -spread)
    let offset = expanded.offsetBy(dx: CGFloat(options.offsetX), dy: CGFloat(options.offsetY))
    let corners = roundedCorners(content.maskedCorners)
    let edgeRadius = max(content.cornerRadius - border, 0)
    let radius = spreadRadius(edgeRadius, spread: spread)
    let curve = content.cornerCurve
    let silhouette = roundedPath(offset, radius: radius, corners: corners, curve: curve)
    let isHidden = !inset && silhouette.isEmpty
    layer.isHidden = isHidden
    guard !isHidden else {
      layer.contents = nil
      layer.shadowPath = nil
      layer.shadowOpacity = 0
      return
    }

    let blurRadius = CGFloat(options.blurRadius)
    let shadowRadius = blurRadius / 2
    let padding = ceil(2 * blurRadius) + 2
    let shadowExtent = offset.insetBy(dx: -padding, dy: -padding)

    // Use GPU-accelerated CALayer.shadowPath when the shadow does not require interior
    // knockout or inset clipping (matching iOS NativeBoxShadow). Keep CPU bitmap
    // rasterization only for inset shadows and outset shadows behind translucent fills
    // whose penumbra overlaps the interior.
    if !inset && (content.opaqueFill || !box.intersects(shadowExtent)) {
      if NitroAnimationContext.isAnimating, let session = NitroAnimationContext.activeSession, layer.shadowOpacity > 0 {
        let fromColor = session.currentPresentedValue(
          for: layer,
          keyPath: "shadowColor",
          fallback: { layer.shadowColor ?? color }
        )
        let fromRadius = session.currentPresentedValue(
          for: layer,
          keyPath: "shadowRadius",
          fallback: { layer.shadowRadius }
        )
        let fromPath = session.currentPresentedValue(
          for: layer,
          keyPath: "shadowPath",
          fallback: { layer.shadowPath ?? silhouette }
        )
        NitroAnimationContext.performApplyingModel {
          self.layer.contents = nil
          self.layer.mask = nil
          self.layer.isGeometryFlipped = false
          self.layer.contentsScale = content.displayScale
          self.layer.frame = box
          self.layer.shadowColor = self.color
          self.layer.shadowOffset = .zero
          self.layer.shadowOpacity = 1
          self.layer.shadowRadius = shadowRadius
          self.layer.shadowPath = silhouette
        }
        let targetColor = color
        session.recordLayerChange(
          layer: layer,
          keyPath: "shadowColor",
          fromValue: fromColor,
          readToValue: { [weak layer] in layer?.shadowColor ?? targetColor },
          syncModel: { [weak layer] value in
            guard let layer, let value else { return }
            let cfObject = value as AnyObject
            if CFGetTypeID(cfObject) == CGColor.typeID {
              layer.shadowColor = (cfObject as! CGColor)
            }
          }
        )
        session.recordLayerChange(
          layer: layer,
          keyPath: "shadowRadius",
          fromValue: fromRadius,
          readToValue: { [weak layer] in layer?.shadowRadius ?? shadowRadius },
          syncModel: { [weak layer] value in
            guard let layer, let number = value as? NSNumber else { return }
            layer.shadowRadius = CGFloat(number.doubleValue)
          }
        )
        session.recordLayerChange(
          layer: layer,
          keyPath: "shadowPath",
          fromValue: fromPath,
          readToValue: { [weak layer] in layer?.shadowPath ?? silhouette },
          syncModel: { [weak layer] value in
            guard let layer, let value else { return }
            let cfObject = value as AnyObject
            if CFGetTypeID(cfObject) == CGPath.typeID {
              layer.shadowPath = (cfObject as! CGPath)
            }
          }
        )
        return
      }
      layer.contents = nil
      layer.mask = nil
      // Host layer is already flipped (FlippedView); keeping `isGeometryFlipped = false`
      // inherits top-down coordinates without double-flipping shadowPath.
      layer.isGeometryFlipped = false
      layer.contentsScale = content.displayScale
      layer.frame = box
      layer.shadowColor = color
      layer.shadowOffset = .zero
      layer.shadowOpacity = 1
      layer.shadowRadius = shadowRadius
      layer.shadowPath = silhouette
      return
    }

    // Fallback to CPU rasterization for inset shadows and translucent knockout shadows.
    layer.shadowOpacity = 0
    layer.shadowPath = nil
    layer.shadowColor = nil
    layer.isGeometryFlipped = false
    layer.contentsGravity = .resize

    let canvasRect: CGRect = inset ? edge : shadowExtent
    let scale = content.displayScale
    let pixelWidth = Int(ceil(canvasRect.width * scale))
    let pixelHeight = Int(ceil(canvasRect.height * scale))
    guard pixelWidth > 0, pixelHeight > 0 else {
      layer.isHidden = true
      layer.contents = nil
      return
    }

    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let bitmapInfo = CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
    guard let ctx = CGContext(
      data: nil,
      width: pixelWidth,
      height: pixelHeight,
      bitsPerComponent: 8,
      bytesPerRow: pixelWidth * 4,
      space: colorSpace,
      bitmapInfo: bitmapInfo
    ) else {
      return
    }

    // Flip into top-down view coordinate space anchored at canvasRect.origin.
    ctx.scaleBy(x: scale, y: scale)
    ctx.translateBy(x: 0, y: canvasRect.height)
    ctx.scaleBy(x: 1, y: -1)
    ctx.translateBy(x: -canvasRect.minX, y: -canvasRect.minY)

    let clipPath = roundedPath(edge, radius: edgeRadius, corners: corners, curve: curve)
    let shift = max(canvasRect.width, canvasRect.height) + padding * 2 + 1024

    if inset {
      // Clip strictly inside the box edge, then cast an inward shadow from the inverted silhouette.
      ctx.addPath(clipPath)
      ctx.clip()

      let exterior = edge.insetBy(dx: -padding - 4, dy: -padding - 4)
      ctx.setShadow(
        offset: CGSize(width: shift * scale, height: 0),
        blur: blurRadius * scale,
        color: color
      )
      ctx.translateBy(x: -shift, y: 0)
      ctx.addRect(exterior)
      if !silhouette.isEmpty {
        ctx.addPath(silhouette)
      }
      ctx.setFillColor(NSColor.black.cgColor)
      ctx.fillPath(using: .evenOdd)
    } else {
      // Knock out the interior so translucent backgrounds do not show outset shadows through them.
      if !content.opaqueFill {
        ctx.addRect(canvasRect)
        ctx.addPath(clipPath)
        ctx.clip(using: .evenOdd)
      }

      ctx.setShadow(
        offset: CGSize(width: shift * scale, height: 0),
        blur: blurRadius * scale,
        color: color
      )
      ctx.translateBy(x: -shift, y: 0)
      ctx.addPath(silhouette)
      ctx.setFillColor(NSColor.black.cgColor)
      ctx.fillPath()
    }

    layer.contentsScale = scale
    layer.frame = canvasRect
    layer.contents = ctx.makeImage()
  }

  private func roundedCorners(_ mask: CACornerMask) -> RectCornerSet {
    var corners: RectCornerSet = []
    if mask.contains(.layerMinXMinYCorner) { corners.insert(.topLeft) }
    if mask.contains(.layerMaxXMinYCorner) { corners.insert(.topRight) }
    if mask.contains(.layerMinXMaxYCorner) { corners.insert(.bottomLeft) }
    if mask.contains(.layerMaxXMaxYCorner) { corners.insert(.bottomRight) }
    return corners
  }

  private func roundedPath(
    _ rect: CGRect,
    radius: CGFloat,
    corners: RectCornerSet,
    curve: CALayerCornerCurve
  ) -> CGPath {
    guard !rect.isNull, !rect.isEmpty else { return CGMutablePath() }
    let limit = min(rect.width, rect.height) / 2
    let r = min(limit, radius)
    if corners.isEmpty || r == 0 {
      return CGPath(rect: rect, transform: nil)
    }
    let style: RoundedCornerStyle = curve == .circular ? .circular : .continuous
    let shape = RoundedRectangle(cornerRadius: r, style: style)
    var path = shape.path(in: rect).cgPath
    let selected: [RectCornerSet] = [.topLeft, .topRight, .bottomLeft, .bottomRight]
    for corner in selected where !corners.contains(corner) {
      let left = corner == .topLeft || corner == .bottomLeft
      let top = corner == .topLeft || corner == .topRight
      let x = left ? rect.minX : rect.midX
      let y = top ? rect.minY : rect.midY
      let quadrant = CGRect(x: x, y: y, width: rect.width / 2, height: rect.height / 2)
      let square = CGPath(rect: quadrant, transform: nil)
      path = path.union(square)
    }
    return path
  }

  private func spreadRadius(_ radius: CGFloat, spread: CGFloat) -> CGFloat {
    let distance = abs(spread)
    if radius >= distance { return radius + spread }
    let ratio = radius / distance
    let correction = pow(1 - ratio, 3)
    return max(0, radius + spread * (1 - correction))
  }
}
