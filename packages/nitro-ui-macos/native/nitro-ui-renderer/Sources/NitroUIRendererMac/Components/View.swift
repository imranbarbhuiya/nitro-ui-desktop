public import AppKit
internal import NitroModules
internal import QuartzCore

public protocol View: AnyObject {
  associatedtype ViewType: NSView
  associatedtype AllowedChildrenType
  var view: ViewType { get }
  var layoutNode: LayoutNode { get }
  var parentReference: (any HybridViewSpec)? { get set }
  var gestureRecognizers: [any HybridGestureRecognizerSpec] { get set }
  var layoutNodePtr: Double { get }
  var cornerCurve: CornerCurve { get set }
}

private func backingLayer(of view: NSView) -> CALayer {
  if let flipped = view as? FlippedView {
    return flipped.ensureLayer()
  }
  if !view.wantsLayer {
    view.wantsLayer = true
  }
  if let layer = view.layer {
    return layer
  }
  let created = view.makeBackingLayer()
  view.layer = created
  return created
}

private func extractCGColor(_ value: Any?) -> CGColor? {
  guard let value else { return nil }
  let cfObject = value as AnyObject
  guard CFGetTypeID(cfObject) == CGColor.typeID else { return nil }
  return (cfObject as! CGColor)
}

public extension View {
  private var styledContent: NSView {
    if let host = view as? any ShadowContentHost {
      return host.styledContent
    }
    return view
  }

  var safeAreaInsets: EdgeInsets {
    return EdgeInsets(view.safeAreaInsets)
  }

  var parent: (any HybridViewSpec)? {
    return parentReference
  }

  /// Discards the measured size and lays the view's tree out again before the next frame is drawn, so the new frames
  /// reach the screen with the content that caused them.
  ///
  /// Call it on the main thread when the content's size changes outside a React update, such as when the user types.
  /// The pass runs in the next turn of the run loop, or in the layout phase of the display pass that draws the frame
  /// if that comes first. A request made during that layout phase, such as from `layout()`, is laid out in the same
  /// display pass.
  /// Call it only when the content's size changed, not every time the view receives a frame in `setFrame` or
  /// `layout()`. A view that asks for layout again after every pass is put off to the next turn of the run loop, and
  /// Debug builds report it.
  /// In a prop setter ``LayoutNode/markDirty()`` is enough, because the renderer runs layout at the end of the update.
  /// Main thread only: a call from any other thread stops the app, in Release builds too.
  func invalidateLayout() {
    layoutNode.markDirty()
    LayoutRequests.shared.add(self)
  }

  var backgroundColor: Double? {
    if let flipped = view as? FlippedView {
      guard let rgba = flipped.nitroBackgroundColor?.rgba else { return nil }
      return Double(rgba)
    }
    guard let cgColor = view.layer?.backgroundColor,
          let color = NSColor(cgColor: cgColor),
          let rgba = color.rgba else {
      return nil
    }
    return Double(rgba)
  }

  func setBackgroundColor(color: Double?) throws {
    let nsColor: NSColor?
    if let color {
      guard let rgba = UInt32(exactly: color) else {
        throw RuntimeError(
          "Invalid background color \(color): expected an integer between 0 and 0xffffffff in 0xRRGGBBAA format."
        )
      }
      nsColor = NSColor(rgba: rgba)
    } else {
      nsColor = nil
    }

    let apply: () -> Void = {
      if let flipped = self.view as? FlippedView {
        flipped.nitroBackgroundColor = nsColor
      } else {
        let layer = backingLayer(of: self.view)
        NitroAnimationContext.performWithoutImplicitAnimations {
          layer.backgroundColor = nsColor?.cgColor
        }
      }
    }

    if NitroAnimationContext.isAnimating, let session = NitroAnimationContext.activeSession {
      let content = styledContent
      let layer = backingLayer(of: content)
      let fromColor = session.currentPresentedValue(
        for: layer,
        keyPath: "backgroundColor",
        fallback: { layer.backgroundColor ?? NSColor.clear.cgColor }
      )
      NitroAnimationContext.performApplyingModel {
        apply()
      }
      let fallbackToColor = nsColor?.cgColor ?? NSColor.clear.cgColor
      session.recordLayerChange(
        layer: layer,
        keyPath: "backgroundColor",
        fromValue: fromColor ?? NSColor.clear.cgColor,
        readToValue: { [weak layer] in layer?.backgroundColor ?? fallbackToColor },
        syncModel: { [weak view = self.view, weak layer] value in
          guard let cgColor = extractCGColor(value) else { return }
          let frozenColor = NSColor(cgColor: cgColor)
          if let flipped = view as? FlippedView {
            flipped.nitroBackgroundColor = frozenColor
          }
          layer?.backgroundColor = cgColor
        }
      )
      return
    }
    apply()
  }

  var opacity: Double {
    get { Double(view.alphaValue) }
    set {
      let alpha = CGFloat(newValue)
      if NitroAnimationContext.isAnimating, let session = NitroAnimationContext.activeSession {
        let layer = backingLayer(of: view)
        let fromValue = session.currentPresentedValue(
          for: layer,
          keyPath: "opacity",
          fallback: { layer.opacity }
        )
        NitroAnimationContext.performApplyingModel {
          self.view.alphaValue = alpha
        }
        NitroMaskedView.invalidateMask(containing: view)
        session.recordLayerChange(
          layer: layer,
          keyPath: "opacity",
          fromValue: fromValue,
          readToValue: { [weak layer] in layer?.opacity ?? Float(alpha) },
          syncModel: { [weak view = self.view, weak layer] value in
            guard let number = value as? NSNumber else { return }
            let frozen = CGFloat(number.doubleValue)
            view?.alphaValue = frozen
            layer?.opacity = Float(frozen)
          }
        )
        return
      }
      NitroAnimationContext.performWithoutImplicitAnimations {
        self.view.alphaValue = alpha
      }
      NitroMaskedView.invalidateMask(containing: view)
    }
  }

  func setHidden(hidden: Bool) {
    view.isHidden = hidden
    NitroMaskedView.invalidateMask(containing: view)
  }

  var borderWidth: Double? {
    get { Double(backingLayer(of: styledContent).borderWidth) }
    set {
      let layer = backingLayer(of: styledContent)
      let width = CGFloat(newValue ?? 0)
      let apply: () -> Void = {
        NitroAnimationContext.performWithoutImplicitAnimations {
          layer.borderWidth = width
        }
        (self.view as? NativeContainerView)?.needsLayout = true
      }
      if NitroAnimationContext.isAnimating, let session = NitroAnimationContext.activeSession {
        let fromWidth = session.currentPresentedValue(
          for: layer,
          keyPath: "borderWidth",
          fallback: { layer.borderWidth }
        )
        NitroAnimationContext.performApplyingModel {
          apply()
        }
        session.recordLayerChange(
          layer: layer,
          keyPath: "borderWidth",
          fromValue: fromWidth,
          readToValue: { [weak layer] in layer?.borderWidth ?? width },
          syncModel: { [weak view = self.view, weak layer] value in
            guard let number = value as? NSNumber else { return }
            layer?.borderWidth = CGFloat(number.doubleValue)
            (view as? NativeContainerView)?.needsLayout = true
          }
        )
        return
      }
      apply()
    }
  }

  var borderColor: Double? {
    if let flipped = styledContent as? FlippedView {
      guard let rgba = flipped.nitroBorderColor?.rgba else { return nil }
      return Double(rgba)
    }
    guard let cgColor = styledContent.layer?.borderColor,
          let color = NSColor(cgColor: cgColor),
          let rgba = color.rgba else {
      return nil
    }
    return Double(rgba)
  }

  func setBorderColor(color: Double?) throws {
    let nsColor: NSColor?
    if let color {
      guard let rgba = UInt32(exactly: color) else {
        throw RuntimeError(
          "Invalid border color \(color): expected an integer between 0 and 0xffffffff in 0xRRGGBBAA format."
        )
      }
      nsColor = NSColor(rgba: rgba)
    } else {
      nsColor = nil
    }

    let content = styledContent
    let apply: () -> Void = {
      if let flipped = content as? FlippedView {
        flipped.nitroBorderColor = nsColor
      } else {
        let layer = backingLayer(of: content)
        NitroAnimationContext.performWithoutImplicitAnimations {
          layer.borderColor = nsColor?.cgColor
        }
      }
    }

    if NitroAnimationContext.isAnimating, let session = NitroAnimationContext.activeSession {
      let layer = backingLayer(of: content)
      let fromColor = session.currentPresentedValue(
        for: layer,
        keyPath: "borderColor",
        fallback: { layer.borderColor ?? NSColor.clear.cgColor }
      )
      NitroAnimationContext.performApplyingModel {
        apply()
      }
      let fallbackToColor = nsColor?.cgColor ?? NSColor.clear.cgColor
      session.recordLayerChange(
        layer: layer,
        keyPath: "borderColor",
        fromValue: fromColor ?? NSColor.clear.cgColor,
        readToValue: { [weak layer] in layer?.borderColor ?? fallbackToColor },
        syncModel: { [weak content, weak layer] value in
          guard let cgColor = extractCGColor(value) else { return }
          let frozenColor = NSColor(cgColor: cgColor)
          if let flipped = content as? FlippedView {
            flipped.nitroBorderColor = frozenColor
          }
          layer?.borderColor = cgColor
        }
      )
      return
    }
    apply()
  }

  var cornerRadius: Double {
    get { Double(backingLayer(of: styledContent).cornerRadius) }
    set {
      let layer = backingLayer(of: styledContent)
      let radius = CGFloat(newValue)
      let apply: () -> Void = {
        NitroAnimationContext.performWithoutImplicitAnimations {
          layer.cornerRadius = radius
        }
        (self.view as? NativeContainerView)?.updateBackgroundGradientCorners()
        (self.view as? NitroImageView)?.updateImageCornerRadius()
      }
      if NitroAnimationContext.isAnimating, let session = NitroAnimationContext.activeSession {
        let fromRadius = session.currentPresentedValue(
          for: layer,
          keyPath: "cornerRadius",
          fallback: { layer.cornerRadius }
        )
        NitroAnimationContext.performApplyingModel {
          layer.cornerRadius = radius
        }
        // Outside the block above, so that these record the changes of their own layers.
        (view as? NativeContainerView)?.updateBackgroundGradientCorners()
        (view as? NitroImageView)?.updateImageCornerRadius()
        session.recordLayerChange(
          layer: layer,
          keyPath: "cornerRadius",
          fromValue: fromRadius,
          readToValue: { [weak layer] in layer?.cornerRadius ?? radius },
          syncModel: { [weak view = self.view, weak layer] value in
            guard let number = value as? NSNumber else { return }
            layer?.cornerRadius = CGFloat(number.doubleValue)
            (view as? NativeContainerView)?.updateBackgroundGradientCorners()
            (view as? NitroImageView)?.updateImageCornerRadius()
          }
        )
        return
      }
      apply()
    }
  }

  var maskedCorners: [Corner] {
    get {
      let mask = backingLayer(of: styledContent).maskedCorners
      let corners: [Corner] = [.topleft, .topright, .bottomleft, .bottomright]
      return corners.filter { mask.contains($0.toCACornerMask()) }
    }
    set {
      var mask: CACornerMask = []
      for corner in newValue {
        mask.formUnion(corner.toCACornerMask())
      }
      let layer = backingLayer(of: styledContent)
      NitroAnimationContext.performWithoutImplicitAnimations {
        layer.maskedCorners = mask
      }
      (view as? NativeContainerView)?.updateBackgroundGradientCorners()
      (view as? NitroImageView)?.updateImageCornerRadius()
    }
  }

  var cornerCurve: CornerCurve {
    get { CornerCurve(backingLayer(of: styledContent).cornerCurve) }
    set {
      let layer = backingLayer(of: styledContent)
      let curve = newValue.toCALayerCornerCurve()
      NitroAnimationContext.performWithoutImplicitAnimations {
        layer.cornerCurve = curve
      }
      (view as? NativeContainerView)?.updateBackgroundGradientCorners()
      (view as? NitroImageView)?.updateImageCornerRadius()
    }
  }

  var translation: Point3D {
    if let transformable = view as? any TransformableView {
      return transformable.nitroTransform.translation
    }
    let transform = backingLayer(of: view).transform
    return Point3D(x: Double(transform.m41), y: Double(transform.m42), z: Double(transform.m43))
  }

  func setTranslation(x: Double, y: Double, z: Double) throws {
    guard x.isFinite && y.isFinite && z.isFinite else {
      throw RuntimeError("Invalid translation (\(x), \(y), \(z)): expected finite numbers.")
    }
    if let transformable = view as? any TransformableView {
      let next = Point3D(x: x, y: y, z: z)
      let layer = backingLayer(of: view)
      if !NitroAnimationContext.isAnimating,
         !NitroAnimationRegistry.hasActiveAnimation(on: layer, keyPath: "transform"),
         transformable.nitroTransform.translation == next {
        return
      }
      transformable.nitroTransform.translation = next
      transformable.applyNitroTransform()
      return
    }
    let layer = backingLayer(of: view)
    var transform = layer.transform
    transform.m41 = CGFloat(x)
    transform.m42 = CGFloat(y)
    transform.m43 = CGFloat(z)
    if !NitroAnimationContext.isAnimating,
       !NitroAnimationRegistry.hasActiveAnimation(on: layer, keyPath: "transform"),
       CATransform3DEqualToTransform(layer.transform, transform) {
      return
    }
    NitroAnimationContext.performWithoutImplicitAnimations {
      layer.transform = transform
    }
    if !CATransform3DIsIdentity(transform) && NitroScrollView.hasUnscheduledDeferredScrollViews {
      NitroScrollView.scheduleCoalescedFlush(for: view)
    }
  }

  private func fallbackTransformComponent(_ keyPath: String) -> Double {
    (backingLayer(of: view).value(forKeyPath: keyPath) as? NSNumber)?.doubleValue ?? 0
  }

  var scale: Point3D {
    if let transformable = view as? any TransformableView {
      return transformable.nitroTransform.scale
    }
    return Point3D(
      x: fallbackTransformComponent("transform.scale.x"),
      y: fallbackTransformComponent("transform.scale.y"),
      z: fallbackTransformComponent("transform.scale.z")
    )
  }

  func setScale(x: Double, y: Double, z: Double) throws {
    guard x.isFinite && y.isFinite && z.isFinite else {
      throw RuntimeError("Invalid scale (\(x), \(y), \(z)): expected finite numbers.")
    }
    let zeroScaleReplacement = 0.00001
    let next = Point3D(
      x: x == 0 ? zeroScaleReplacement : x,
      y: y == 0 ? zeroScaleReplacement : y,
      z: z == 0 ? zeroScaleReplacement : z
    )
    if let transformable = view as? any TransformableView {
      let layer = backingLayer(of: view)
      if !NitroAnimationContext.isAnimating,
         !NitroAnimationRegistry.hasActiveAnimation(on: layer, keyPath: "transform"),
         transformable.nitroTransform.scale == next {
        return
      }
      transformable.nitroTransform.scale = next
      transformable.applyNitroTransform()
      return
    }
    let layer = backingLayer(of: view)
    NitroAnimationContext.performWithoutImplicitAnimations {
      layer.setValue(next.x, forKeyPath: "transform.scale.x")
      layer.setValue(next.y, forKeyPath: "transform.scale.y")
      layer.setValue(next.z, forKeyPath: "transform.scale.z")
    }
    if (next.x != 1 || next.y != 1 || next.z != 1) && NitroScrollView.hasUnscheduledDeferredScrollViews {
      NitroScrollView.scheduleCoalescedFlush(for: view)
    }
  }

  var rotation: Double {
    if let transformable = view as? any TransformableView {
      return Self.normalizedAngle(transformable.nitroTransform.rotationRadians) * 180 / .pi
    }
    return fallbackTransformComponent("transform.rotation.z") * 180 / .pi
  }

  private static func normalizedAngle(_ radians: Double) -> Double {
    return atan2(sin(radians), cos(radians))
  }

  func setRotation(degrees: Double) throws {
    guard degrees.isFinite else {
      throw RuntimeError("Invalid rotation \(degrees): expected a finite number.")
    }
    let radians = degrees.truncatingRemainder(dividingBy: 360) * .pi / 180
    let normalized = Self.normalizedAngle(radians)
    if let transformable = view as? any TransformableView {
      let layer = backingLayer(of: view)
      let isUnchanged = abs(Self.normalizedAngle(transformable.nitroTransform.rotationRadians) - normalized) < 1e-9
      if !NitroAnimationContext.isAnimating,
         !NitroAnimationRegistry.hasActiveAnimation(on: layer, keyPath: "transform"),
         isUnchanged {
        return
      }
      if !isUnchanged {
        transformable.nitroTransform.rotationRadians = radians
      }
      transformable.applyNitroTransform()
      return
    }
    let layer = backingLayer(of: view)
    NitroAnimationContext.performWithoutImplicitAnimations {
      layer.setValue(normalized, forKeyPath: "transform.rotation.z")
    }
    if normalized != 0 && NitroScrollView.hasUnscheduledDeferredScrollViews {
      NitroScrollView.scheduleCoalescedFlush(for: view)
    }
  }

  func getFrame() -> Frame {
    let frame = view.frame
    return Frame(
      x: Double(frame.origin.x),
      y: Double(frame.origin.y),
      width: Double(frame.size.width),
      height: Double(frame.size.height)
    )
  }

  func getFrameInWindow() -> Frame {
    return NitroViewGeometry.frameInWindow(of: view)
  }

  internal func applyAnimatedFrame(_ rect: NSRect) {
    if view.frame != rect {
      NitroMaskedView.invalidateMask(containing: view)
    }
    if NitroAnimationContext.isAnimating, let session = NitroAnimationContext.activeSession {
      let layer = backingLayer(of: view)
      let fromPositionValue = session.currentPresentedValue(
        for: layer,
        keyPath: "position",
        fallback: { NSValue(point: layer.position) }
      )
      let fromBoundsValue = session.currentPresentedValue(
        for: layer,
        keyPath: "bounds",
        fallback: { NSValue(rect: layer.bounds) }
      )
      let transformable = view as? any TransformableView
      let oldModelTransform = layer.transform
      let fromTransformValue = transformable.map { _ in
        session.currentPresentedValue(
          for: layer,
          keyPath: "transform",
          fallback: { NSValue(caTransform3D: layer.transform) }
        )
      }

      let following = (view as? any BoundsFollowingLayersView)?.layerPropertiesFollowingBounds ?? []
      let followingValues = following.map { layer, keyPath in
        let model = layer.value(forKeyPath: keyPath)
        return (model: model, presented: session.currentPresentedValue(for: layer, keyPath: keyPath, fallback: { model }))
      }

      NitroAnimationContext.performApplyingModel {
        self.view.frame = rect
        transformable?.applyNitroTransform()
      }

      let targetPosition = layer.position
      let targetBounds = layer.bounds
      let fromPosition = (fromPositionValue as? NSValue)?.pointValue ?? targetPosition
      let fromBounds = (fromBoundsValue as? NSValue)?.rectValue ?? targetBounds
      let animatesBounds = fromBounds != targetBounds || NitroAnimationRegistry.hasActiveAnimation(on: layer, keyPath: "bounds")

      for ((layer, keyPath), before) in zip(following, followingValues) {
        // A change this block already recorded reads its end value when the animation starts.
        guard !session.hasRecordedChange(layer: layer, keyPath: keyPath) else { continue }
        let isChanged = (before.model as? NSObject) != (layer.value(forKeyPath: keyPath) as? NSObject)
        // Without a change of their own, these go along with the bounds, but the corner radius can be another
        // animator's. A view that only moves leaves them all alone.
        guard isChanged || (animatesBounds && keyPath != "cornerRadius") else { continue }
        session.recordLayerChange(
          layer: layer,
          keyPath: keyPath,
          fromValue: before.presented,
          readToValue: { [weak layer] in layer?.value(forKeyPath: keyPath) },
          // The view sizes the layer again when its own bounds are frozen.
          syncModel: { _ in }
        )
      }

      if fromPosition != targetPosition || NitroAnimationRegistry.hasActiveAnimation(on: layer, keyPath: "position") {
        session.recordLayerChange(
          layer: layer,
          keyPath: "position",
          fromValue: NSValue(point: fromPosition),
          readToValue: { [weak layer] in NSValue(point: layer?.position ?? targetPosition) },
          syncModel: { [weak view = self.view, weak layer] value in
            guard let view, let layer, let pt = (value as? NSValue)?.pointValue else { return }
            let anchor = layer.anchorPoint
            let size = view.frame.size
            let origin = NSPoint(
              x: pt.x - size.width * anchor.x,
              y: pt.y - size.height * anchor.y
            )
            view.setFrameOrigin(origin)
          }
        )
      }

      if animatesBounds {
        session.recordLayerChange(
          layer: layer,
          keyPath: "bounds",
          fromValue: NSValue(rect: fromBounds),
          readToValue: { [weak layer] in NSValue(rect: layer?.bounds ?? targetBounds) },
          syncModel: { [weak view = self.view] value in
            guard let view, let rectValue = (value as? NSValue)?.rectValue else { return }
            view.setFrameSize(rectValue.size)
          }
        )
      }

      if let transformable, let fromTransformAny = fromTransformValue {
        let targetTransform = layer.transform
        // Only animate transform from setFrame if resizing moved the center it pivots about; never steal another
        // animator's transform animation when only position changed. The model transform doesn't change with the size
        // when it is the identity, but if this block animates the transform to it, that pivots about the center too.
        let movedCenter = fromBounds.size != targetBounds.size
          && session.hasRecordedChange(layer: layer, keyPath: "transform")
        if movedCenter || !CATransform3DEqualToTransform(oldModelTransform, targetTransform) {
          let fromTransform = (fromTransformAny as? NSValue)?.caTransform3DValue ?? targetTransform
          transformable.recordTransformChange(
            in: session,
            layer: layer,
            fromValue: NSValue(caTransform3D: fromTransform),
            fromSize: fromBounds.size
          )
        }
      }
      return
    }

    let transformable = self.view as? any TransformableView
    if self.view.frame == rect {
      if let transformable, !transformable.nitroTransform.isIdentity {
        NitroAnimationContext.performWithoutImplicitAnimations {
          transformable.applyNitroTransform()
        }
      }
      return
    }

    NitroAnimationContext.performWithoutImplicitAnimations {
      self.view.frame = rect
      transformable?.applyNitroTransform()
    }
  }

  func setFrame(frame: Frame) throws {
    let rect = NSRect(x: frame.x, y: frame.y, width: frame.width, height: frame.height)
    applyAnimatedFrame(rect)
  }

  func afterUpdate() {}

  var clipsToBounds: Bool {
    get { backingLayer(of: styledContent).masksToBounds }
    set {
      let layer = backingLayer(of: styledContent)
      NitroAnimationContext.performWithoutImplicitAnimations {
        layer.masksToBounds = newValue
      }
    }
  }

  var isUserInteractionEnabled: Bool {
    get {
      if let controllable = view as? any InteractionControllableView {
        return controllable.isUserInteractionEnabled
      }
      if let control = view as? NSControl {
        return control.isEnabled
      }
      return true
    }
    set {
      if let controllable = view as? any InteractionControllableView {
        controllable.isUserInteractionEnabled = newValue
      } else if let control = view as? NSControl {
        control.isEnabled = newValue
      } else {
        assertionFailure("View \(type(of: view)) must conform to InteractionControllableView to support isUserInteractionEnabled.")
      }
    }
  }
}

public extension View where Self: HybridViewSpec {
  func setGestureRecognizers(gestureRecognizers: [any HybridGestureRecognizerSpec]?) throws {
    let nextGestureRecognizers = gestureRecognizers ?? []
    if nextGestureRecognizers.contains(where: { $0 is HybridScrollPanGestureRecognizer }) {
      throw RuntimeError("A scroll view's panGestureRecognizer cannot be attached to a view.")
    }
    for gesture in self.gestureRecognizers {
      let recognizer = gesture.gestureRecognizer
      view.removeGestureRecognizer(recognizer)
      gesture.owner = nil
    }
    for gesture in nextGestureRecognizers {
      if let previousOwner = gesture.owner {
        previousOwner.gestureRecognizers.removeAll { $0 === gesture }
      }
      let recognizer = gesture.gestureRecognizer
      view.addGestureRecognizer(recognizer)
      gesture.owner = self
    }
    self.gestureRecognizers = nextGestureRecognizers
  }

  var layoutNodePtr: Double {
    layoutNode.bindFrameOwner(self)
    let address = UInt(bitPattern: layoutNode.ref)
    let bits = UInt64(address)
    return Double(bitPattern: bits)
  }

  func appendChild(child: any HybridViewSpec) throws {
    let childView = try getAllowedChildView(child: child)
    styledContent.addSubview(childView)
    child.parentReference = self
    NitroMaskedView.invalidateMask(containing: view)
  }

  func insertBefore(child: any HybridViewSpec, beforeChild: any HybridViewSpec) throws {
    let childView = try getAllowedChildView(child: child)
    let beforeChildView = try getAllowedChildView(child: beforeChild)
    if child === beforeChild {
      return
    }
    styledContent.addSubview(childView, positioned: .below, relativeTo: beforeChildView)
    child.parentReference = self
    NitroMaskedView.invalidateMask(containing: view)
  }

  func removeChild(child: any HybridViewSpec) throws {
    let childView = try getAllowedChildView(child: child)
    childView.removeFromSuperview()
    child.parentReference = nil
    NitroMaskedView.invalidateMask(containing: view)
  }

  private func getAllowedChildView(child: any HybridViewSpec) throws -> NSView {
    if AllowedChildrenType.self == Never.self {
      throw RuntimeError("\(Self.self) does not support children!")
    }
    guard child is AllowedChildrenType else {
      let expectedType = String(describing: AllowedChildrenType.self)
      throw RuntimeError("Unsupported child View type for \(Self.self). Expected \(expectedType).")
    }
    return child.view
  }
}
