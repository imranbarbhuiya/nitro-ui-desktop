internal import AppKit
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

  init(layer: CALayer, displayScale: CGFloat, opaqueFill: Bool) {
    bounds = layer.bounds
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
  let options: BoxShadowOptions

  init(options: BoxShadowOptions) throws {
    guard options.offsetX.isFinite, options.offsetY.isFinite, options.spreadDistance.isFinite,
          options.blurRadius.isFinite, options.blurRadius >= 0 else {
      throw RuntimeError("Box shadows require finite lengths and a nonnegative blur radius.")
    }
    let color = try resolvedShadowColor(options.color)
    self.options = options
    layer.isGeometryFlipped = true
    layer.shadowColor = color
    layer.shadowOffset = .zero
    layer.shadowOpacity = 1
    layer.shadowRadius = CGFloat(options.blurRadius / 2)
  }

  func update(_ content: BoxShadowGeometry) {
    let box = content.bounds
    layer.contentsScale = content.displayScale
    layer.frame = box
    let inset = options.inset
    let border = inset ? content.borderWidth : 0
    let edge = box.insetBy(dx: border, dy: border)
    guard !edge.isNull, !edge.isEmpty else {
      layer.isHidden = true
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
    layer.isHidden = !inset && silhouette.isEmpty
    guard !layer.isHidden else { return }
    let padding = ceil(4 * layer.shadowRadius) + 1
    if inset {
      let exterior = edge.insetBy(dx: -padding, dy: -padding)
      let caster = CGPath(rect: exterior, transform: nil)
      layer.shadowPath = caster.subtracting(silhouette)
    } else {
      layer.shadowPath = silhouette
    }
    let shadowExtent = offset.insetBy(dx: -padding, dy: -padding)
    if !inset && (content.opaqueFill || !box.intersects(shadowExtent)) {
      layer.mask = nil
      return
    }
    let shape = layer.mask as? CAShapeLayer ?? CAShapeLayer()
    shape.isGeometryFlipped = true
    shape.contentsScale = content.displayScale
    let clip = roundedPath(edge, radius: edgeRadius, corners: corners, curve: curve)
    if inset {
      shape.path = clip
      shape.frame = layer.bounds
    } else {
      let extent = shadowExtent
      let outside = CGPath(rect: extent, transform: nil)
      shape.bounds = extent
      shape.position = CGPoint(x: extent.midX, y: extent.midY)
      shape.path = outside.subtracting(clip)
    }
    layer.mask = shape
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
