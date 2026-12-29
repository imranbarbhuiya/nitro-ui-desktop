internal import AppKit
internal import Foundation
internal import NitroModules
internal import QuartzCore

final class NativeContainerView: FlippedView, ShadowContentHost, BoundsFollowingLayersView {
  private var shadowContent: FlippedView?
  private var shadows: [NativeBoxShadow] = []
  private var shadowGeometry: BoxShadowGeometry?
  private var opaqueFill = false
  private var hasAppliedCornerRadius = false
  var styledContent: FlippedView { shadowContent ?? self }

  var requestedCornerRadius: CGFloat = 0 {
    didSet { updateCornerRadius() }
  }

  func setRequestedCornerRadius(_ radius: CGFloat) {
    let shortestSide = min(bounds.width, bounds.height)
    let maximumRadius = shortestSide / 2
    let effectiveRadius = shortestSide > 0 ? min(radius, maximumRadius) : radius
    let content = styledContent.ensureLayer()

    if NitroAnimationContext.isAnimating, let session = NitroAnimationContext.activeSession {
      let fromValue = session.currentPresentedValue(
        for: content,
        keyPath: "cornerRadius",
        fallback: { content.cornerRadius }
      )
      NitroAnimationContext.performApplyingModel {
        content.cornerRadius = effectiveRadius
      }
      // Outside the block above, so that the gradient and the shadows record their changes too.
      updateBackgroundGradientCorners()
      requestedCornerRadius = radius
      session.recordLayerChange(
        layer: content,
        keyPath: "cornerRadius",
        fromValue: fromValue,
        readToValue: { [weak content] in content?.cornerRadius ?? effectiveRadius },
        syncModel: { [weak self, weak content] value in
          guard let self, let content, let number = value as? NSNumber else { return }
          let frozen = CGFloat(number.doubleValue)
          self.requestedCornerRadius = frozen
          content.cornerRadius = frozen
          self.updateBackgroundGradientCorners()
        }
      )
      return
    }

    requestedCornerRadius = radius
  }

  var layerPropertiesFollowingBounds: [(layer: CALayer, keyPath: String)] {
    let content = styledContent.ensureLayer()
    var properties: [(layer: CALayer, keyPath: String)] = [(content, "cornerRadius")]
    if shadowContent != nil {
      properties += [(content, "bounds"), (content, "position")]
    }
    if let gradient = backgroundGradientLayer {
      properties += [(gradient, "bounds"), (gradient, "position"), (gradient, "cornerRadius")]
    }
    for shadow in shadows {
      properties.append((shadow.layer, "shadowPath"))
      if let mask = shadow.layer.mask {
        properties += [(mask, "bounds"), (mask, "position"), (mask, "path")]
      }
    }
    return properties
  }

  private var backgroundGradientLayer: CAGradientLayer?

  override var nitroBackgroundColor: NSColor? {
    get {
      if let shadowContent {
        return shadowContent.nitroBackgroundColor
      }
      return super.nitroBackgroundColor
    }
    set {
      NitroAnimationContext.performWithoutImplicitAnimations {
        self.backgroundGradientLayer?.removeFromSuperlayer()
        self.backgroundGradientLayer = nil
      }
      if let shadowContent {
        shadowContent.nitroBackgroundColor = newValue
        needsLayout = true
      } else {
        super.nitroBackgroundColor = newValue
      }
      opaqueFill = newValue?.cgColor.alpha == 1
      if !shadows.isEmpty {
        updateShadowGeometry()
      }
    }
  }

  override func setFrameSize(_ newSize: NSSize) {
    super.setFrameSize(newSize)
    shadowContent?.frame = bounds
    updateCornerRadius()
    updateGradientFrame()
    updateShadowGeometryIfNeeded()
  }

  override func layout() {
    super.layout()
    shadowContent?.frame = bounds
    updateCornerRadius()
    updateGradientFrame()
    updateShadowGeometryIfNeeded()
  }

  override func viewDidChangeBackingProperties() {
    super.viewDidChangeBackingProperties()
    updateShadowGeometryIfNeeded()
  }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    updateShadowGeometryIfNeeded()
  }

  override func viewWillDraw() {
    super.viewWillDraw()
    updateShadowGeometryIfNeeded()
  }

  func setBackgroundGradient(_ gradient: LinearGradientOptions) throws {
    let colors = gradient.colors
    guard colors.count >= 2 else {
      throw RuntimeError("Linear gradients require at least two colors.")
    }
    let nativeColors = try colors.map { value -> CGColor in
      guard let rgba = UInt32(exactly: value) else {
        throw RuntimeError("Gradient colors must be integers in 0xRRGGBBAA format.")
      }
      return NSColor(rgba: rgba).cgColor
    }

    let nativeLocations: [NSNumber]?
    if let locations = gradient.locations {
      guard locations.count == colors.count else {
        throw RuntimeError("Gradient locations must match the number of colors.")
      }
      var previous = 0.0
      nativeLocations = try locations.map { location in
        guard location.isFinite && location >= previous && location <= 1 else {
          throw RuntimeError("Gradient locations must be ascending values between zero and one.")
        }
        previous = location
        return NSNumber(value: location)
      }
    } else {
      nativeLocations = nil
    }

    let start = gradient.start ?? Point(x: 0.5, y: 0)
    let end = gradient.end ?? Point(x: 0.5, y: 1)
    guard start.x.isFinite && start.y.isFinite && end.x.isFinite && end.y.isFinite else {
      throw RuntimeError("Gradient start and end coordinates must be finite.")
    }

    let targetStart = CGPoint(x: start.x, y: start.y)
    let targetEnd = CGPoint(x: end.x, y: end.y)

    if NitroAnimationContext.isAnimating,
       let session = NitroAnimationContext.activeSession,
       let gradientLayer = backgroundGradientLayer {
      let fromColors = session.currentPresentedValue(
        for: gradientLayer,
        keyPath: "colors",
        fallback: { gradientLayer.colors }
      )
      let fromLocations = session.currentPresentedValue(
        for: gradientLayer,
        keyPath: "locations",
        fallback: { gradientLayer.locations }
      )
      let fromStart = session.currentPresentedValue(
        for: gradientLayer,
        keyPath: "startPoint",
        fallback: { NSValue(point: gradientLayer.startPoint) }
      )
      let fromEnd = session.currentPresentedValue(
        for: gradientLayer,
        keyPath: "endPoint",
        fallback: { NSValue(point: gradientLayer.endPoint) }
      )
      NitroAnimationContext.performApplyingModel {
        self.opaqueFill = nativeColors.allSatisfy { $0.alpha == 1 }
        gradientLayer.colors = nativeColors
        gradientLayer.locations = nativeLocations
        gradientLayer.startPoint = targetStart
        gradientLayer.endPoint = targetEnd
        self.updateShadowGeometry()
      }
      session.recordLayerChange(
        layer: gradientLayer,
        keyPath: "colors",
        fromValue: fromColors,
        readToValue: { [weak gradientLayer] in gradientLayer?.colors ?? nativeColors },
        syncModel: { [weak gradientLayer] value in
          gradientLayer?.colors = value as? [Any]
        }
      )
      if nativeLocations != nil || fromLocations != nil {
        session.recordLayerChange(
          layer: gradientLayer,
          keyPath: "locations",
          fromValue: fromLocations,
          readToValue: { [weak gradientLayer] in gradientLayer?.locations ?? nativeLocations },
          syncModel: { [weak gradientLayer] value in
            gradientLayer?.locations = value as? [NSNumber]
          }
        )
      }
      session.recordLayerChange(
        layer: gradientLayer,
        keyPath: "startPoint",
        fromValue: fromStart,
        readToValue: { [weak gradientLayer] in NSValue(point: gradientLayer?.startPoint ?? targetStart) },
        syncModel: { [weak gradientLayer] value in
          if let pt = (value as? NSValue)?.pointValue {
            gradientLayer?.startPoint = pt
          }
        }
      )
      session.recordLayerChange(
        layer: gradientLayer,
        keyPath: "endPoint",
        fromValue: fromEnd,
        readToValue: { [weak gradientLayer] in NSValue(point: gradientLayer?.endPoint ?? targetEnd) },
        syncModel: { [weak gradientLayer] value in
          if let pt = (value as? NSValue)?.pointValue {
            gradientLayer?.endPoint = pt
          }
        }
      )
      return
    }

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    let targetLayer = styledContent.ensureLayer()
    let gradientLayer: CAGradientLayer
    if let existing = backgroundGradientLayer {
      gradientLayer = existing
    } else {
      if let shadowContent {
        shadowContent.nitroBackgroundColor = nil
      } else {
        super.nitroBackgroundColor = nil
      }
      gradientLayer = CAGradientLayer()
      gradientLayer.frame = bounds
      gradientLayer.masksToBounds = true
      applyCorners(to: gradientLayer)
      gradientLayer.zPosition = -2
      targetLayer.insertSublayer(gradientLayer, at: 0)
      backgroundGradientLayer = gradientLayer
    }
    opaqueFill = nativeColors.allSatisfy { $0.alpha == 1 }
    gradientLayer.colors = nativeColors
    gradientLayer.locations = nativeLocations
    gradientLayer.startPoint = targetStart
    gradientLayer.endPoint = targetEnd
    updateShadowGeometry()
    CATransaction.commit()
  }

  func setBoxShadows(_ options: [BoxShadowOptions]) throws {
    let unchanged = shadows.elementsEqual(options) { $0.options == $1 }
    guard !unchanged else { return }

    if NitroAnimationContext.isAnimating,
       shadows.count == options.count,
       !shadows.isEmpty,
       zip(shadows, options).allSatisfy({ $0.options.inset == $1.inset }) {
      // Every shadow is checked before the first one changes.
      let colors = try options.map(NativeBoxShadow.validatedColor)
      for (index, shadow) in shadows.enumerated() {
        shadow.updateOptions(options[index], color: colors[index])
      }
      shadowGeometry = nil
      updateShadowGeometry()
      return
    }

    let next = try options.map { try NativeBoxShadow(options: $0) }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    for shadow in shadows {
      shadow.layer.removeFromSuperlayer()
    }
    shadows = next
    shadowGeometry = nil
    if next.isEmpty {
      removeShadowContent()
    } else {
      let content = installShadowContent()
      let hostLayer = ensureLayer()
      let contentLayer = content.ensureLayer()
      for shadow in next.reversed() {
        shadow.layer.zPosition = -1
        let parent = shadow.options.inset ? contentLayer : hostLayer
        parent.addSublayer(shadow.layer)
      }
      updateShadowGeometry()
    }
    CATransaction.commit()
  }

  private func installShadowContent() -> FlippedView {
    if let shadowContent { return shadowContent }
    let content = FlippedView(frame: bounds)
    content.autoresizingMask = [.width, .height]
    let children = subviews
    addSubview(content)
    for child in children {
      content.addSubview(child)
    }
    transferShadowContentStyle(from: self, to: content)
    content.nitroBackgroundColor = super.nitroBackgroundColor
    super.nitroBackgroundColor = nil
    if let gradient = backgroundGradientLayer {
      content.ensureLayer().insertSublayer(gradient, at: 0)
    }
    shadowContent = content
    return content
  }

  private func removeShadowContent() {
    guard let content = shadowContent else { return }
    for child in content.subviews {
      addSubview(child)
    }
    transferShadowContentStyle(from: content, to: self)
    super.nitroBackgroundColor = content.nitroBackgroundColor
    if let gradient = backgroundGradientLayer {
      ensureLayer().insertSublayer(gradient, at: 0)
    }
    content.removeFromSuperview()
    shadowContent = nil
  }

  private func updateShadowGeometryIfNeeded() {
    guard !shadows.isEmpty else { return }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    updateShadowGeometry()
    CATransaction.commit()
  }

  private func updateShadowGeometry() {
    guard !shadows.isEmpty else { return }
    let scale = window?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor ?? 2
    let next = BoxShadowGeometry(
      bounds: styledContent.bounds,
      layer: styledContent.ensureLayer(),
      displayScale: scale,
      opaqueFill: opaqueFill
    )
    guard shadowGeometry != next else { return }
    shadowGeometry = next
    for shadow in shadows {
      shadow.update(next)
    }
  }

  private func updateCornerRadius() {
    if requestedCornerRadius == 0 && !hasAppliedCornerRadius {
      return
    }
    let shortestSide = min(bounds.width, bounds.height)
    let maximumRadius = shortestSide / 2
    let effectiveRadius = shortestSide > 0 ? min(requestedCornerRadius, maximumRadius) : requestedCornerRadius
    let content = styledContent.ensureLayer()
    hasAppliedCornerRadius = effectiveRadius != 0
    guard content.cornerRadius != effectiveRadius else { return }
    NitroAnimationContext.performWithoutImplicitAnimations {
      content.cornerRadius = effectiveRadius
    }
    updateBackgroundGradientCorners()
  }

  private func updateGradientFrame() {
    guard let gradientLayer = backgroundGradientLayer else { return }
    if NitroAnimationContext.isAnimating, let session = NitroAnimationContext.activeSession {
      let fromBounds = session.currentPresentedValue(
        for: gradientLayer,
        keyPath: "bounds",
        fallback: { NSValue(rect: gradientLayer.bounds) }
      )
      let fromPos = session.currentPresentedValue(
        for: gradientLayer,
        keyPath: "position",
        fallback: { NSValue(point: gradientLayer.position) }
      )
      NitroAnimationContext.performApplyingModel {
        gradientLayer.frame = self.bounds
      }
      let targetBounds = gradientLayer.bounds
      let targetPos = gradientLayer.position
      session.recordLayerChange(
        layer: gradientLayer,
        keyPath: "bounds",
        fromValue: fromBounds,
        readToValue: { [weak gradientLayer] in NSValue(rect: gradientLayer?.bounds ?? targetBounds) },
        syncModel: { [weak gradientLayer] value in
          if let rect = (value as? NSValue)?.rectValue { gradientLayer?.bounds = rect }
        }
      )
      session.recordLayerChange(
        layer: gradientLayer,
        keyPath: "position",
        fromValue: fromPos,
        readToValue: { [weak gradientLayer] in NSValue(point: gradientLayer?.position ?? targetPos) },
        syncModel: { [weak gradientLayer] value in
          if let pt = (value as? NSValue)?.pointValue { gradientLayer?.position = pt }
        }
      )
      return
    }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    gradientLayer.frame = bounds
    CATransaction.commit()
  }

  func updateBackgroundGradientCorners() {
    updateShadowGeometryIfNeeded()
    guard let gradientLayer = backgroundGradientLayer else { return }
    if NitroAnimationContext.isAnimating, let session = NitroAnimationContext.activeSession {
      let fromRadius = session.currentPresentedValue(
        for: gradientLayer,
        keyPath: "cornerRadius",
        fallback: { gradientLayer.cornerRadius }
      )
      NitroAnimationContext.performApplyingModel {
        self.applyCorners(to: gradientLayer)
      }
      let targetRadius = gradientLayer.cornerRadius
      session.recordLayerChange(
        layer: gradientLayer,
        keyPath: "cornerRadius",
        fromValue: fromRadius,
        readToValue: { [weak gradientLayer] in gradientLayer?.cornerRadius ?? targetRadius },
        syncModel: { [weak gradientLayer] value in
          if let num = value as? NSNumber { gradientLayer?.cornerRadius = CGFloat(num.doubleValue) }
        }
      )
      return
    }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    applyCorners(to: gradientLayer)
    CATransaction.commit()
  }

  private func applyCorners(to gradientLayer: CAGradientLayer) {
    let content = styledContent.ensureLayer()
    gradientLayer.cornerRadius = content.cornerRadius
    gradientLayer.maskedCorners = content.maskedCorners
    gradientLayer.cornerCurve = content.cornerCurve
  }
}
