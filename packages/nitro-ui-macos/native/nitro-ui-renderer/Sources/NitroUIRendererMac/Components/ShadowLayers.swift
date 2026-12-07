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
    // The host layer is already flipped (FlippedView); keeping `isGeometryFlipped = false`
    // inherits top-down coordinates without double-flipping `shadowPath` and the mask.
    layer.isGeometryFlipped = false
  }

  func updateOptions(_ nextOptions: BoxShadowOptions) throws {
    guard nextOptions.offsetX.isFinite, nextOptions.offsetY.isFinite, nextOptions.spreadDistance.isFinite,
          nextOptions.blurRadius.isFinite, nextOptions.blurRadius >= 0 else {
      throw RuntimeError("Box shadows require finite lengths and a nonnegative blur radius.")
    }
    self.color = try resolvedShadowColor(nextOptions.color)
    self.options = nextOptions
  }

  /// Casts every shadow from `shadowPath` on the GPU, like iOS. Inset shadows cast from the area
  /// around the silhouette and are clipped to the box edge; outset shadows behind a translucent
  /// fill are masked out of the box interior.
  func update(_ content: BoxShadowGeometry) {
    let box = content.bounds
    let inset = options.inset
    let border = inset ? content.borderWidth : 0
    let edge = box.insetBy(dx: border, dy: border)
    guard !edge.isNull, !edge.isEmpty else {
      hide()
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
    guard inset || !silhouette.isEmpty else {
      hide()
      return
    }
    NitroAnimationContext.performWithoutImplicitAnimations {
      layer.isHidden = false
    }

    let shadowRadius = CGFloat(options.blurRadius) / 2
    let padding = ceil(4 * shadowRadius) + 1
    let shadowPath: CGPath
    if inset {
      let exterior = edge.insetBy(dx: -padding, dy: -padding)
      shadowPath = CGPath(rect: exterior, transform: nil).subtracting(silhouette)
    } else {
      shadowPath = silhouette
    }
    applyShadow(path: shadowPath, radius: shadowRadius, frame: box, scale: content.displayScale)

    let shadowExtent = offset.insetBy(dx: -padding, dy: -padding)
    NitroAnimationContext.performWithoutImplicitAnimations {
      if !inset && (content.opaqueFill || !box.intersects(shadowExtent)) {
        // The opaque background paints over the entire interior.
        layer.mask = nil
        return
      }
      let shape = layer.mask as? CAShapeLayer ?? CAShapeLayer()
      shape.contentsScale = content.displayScale
      let clip = roundedPath(edge, radius: edgeRadius, corners: corners, curve: curve)
      if inset {
        shape.path = clip
        shape.frame = layer.bounds
      } else {
        // A mask's backing store clips to its own bounds, including the penumbra. While the
        // shadow animates, keep the previous extent too so the mask never clips the shadow
        // mid-flight.
        var extent = shadowExtent
        if NitroAnimationContext.isAnimating, layer.mask === shape {
          extent = extent.union(shape.frame)
        }
        shape.bounds = extent
        shape.position = CGPoint(x: extent.midX, y: extent.midY)
        shape.path = CGPath(rect: extent, transform: nil).subtracting(clip)
      }
      layer.mask = shape
    }
  }

  private func hide() {
    NitroAnimationContext.performWithoutImplicitAnimations {
      layer.isHidden = true
      layer.shadowPath = nil
      layer.shadowOpacity = 0
    }
  }

  private func applyShadow(path: CGPath, radius: CGFloat, frame: CGRect, scale: CGFloat) {
    let apply = {
      self.layer.contentsScale = scale
      self.layer.frame = frame
      self.layer.shadowColor = self.color
      self.layer.shadowOffset = .zero
      self.layer.shadowOpacity = 1
      self.layer.shadowRadius = radius
      self.layer.shadowPath = path
    }
    guard NitroAnimationContext.isAnimating, let session = NitroAnimationContext.activeSession,
          layer.shadowOpacity > 0 else {
      NitroAnimationContext.performWithoutImplicitAnimations(apply)
      return
    }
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
      fallback: { layer.shadowPath ?? path }
    )
    NitroAnimationContext.performApplyingModel(apply)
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
      readToValue: { [weak layer] in layer?.shadowRadius ?? radius },
      syncModel: { [weak layer] value in
        guard let layer, let number = value as? NSNumber else { return }
        layer.shadowRadius = CGFloat(number.doubleValue)
      }
    )
    session.recordLayerChange(
      layer: layer,
      keyPath: "shadowPath",
      fromValue: fromPath,
      readToValue: { [weak layer] in layer?.shadowPath ?? path },
      syncModel: { [weak layer] value in
        guard let layer, let value else { return }
        let cfObject = value as AnyObject
        if CFGetTypeID(cfObject) == CGPath.typeID {
          layer.shadowPath = (cfObject as! CGPath)
        }
      }
    )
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
