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

public extension View {
  var safeAreaInsets: EdgeInsets {
    return EdgeInsets(view.safeAreaInsets)
  }

  var parent: (any HybridViewSpec)? {
    return parentReference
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
    guard let color else {
      if let flipped = view as? FlippedView {
        flipped.nitroBackgroundColor = nil
      } else {
        let layer = backingLayer(of: view)
        NitroAnimationContext.performWithoutImplicitAnimations {
          layer.backgroundColor = nil
        }
      }
      return
    }
    guard let rgba = UInt32(exactly: color) else {
      throw RuntimeError(
        "Invalid background color \(color): expected an integer between 0 and 0xffffffff in 0xRRGGBBAA format."
      )
    }
    let nsColor = NSColor(rgba: rgba)
    if let flipped = view as? FlippedView {
      flipped.nitroBackgroundColor = nsColor
    } else {
      let layer = backingLayer(of: view)
      NitroAnimationContext.performWithoutImplicitAnimations {
        layer.backgroundColor = nsColor.cgColor
      }
    }
  }

  var opacity: Double {
    get { Double(view.alphaValue) }
    set {
      let clamped = CGFloat(newValue)
      if let session = NitroAnimationContext.activeSession {
        let layer = backingLayer(of: view)
        let fromValue = (layer.presentation() ?? layer).opacity
        session.recordLayerChange(
          layer: layer,
          keyPath: "opacity",
          fromValue: fromValue,
          toValue: Float(clamped)
        ) {
          self.view.alphaValue = clamped
        }
        return
      }
      NitroAnimationContext.performWithoutImplicitAnimations {
        self.view.alphaValue = clamped
      }
    }
  }

  func setHidden(hidden: Bool) {
    view.isHidden = hidden
  }

  var borderWidth: Double? {
    get { Double(backingLayer(of: view).borderWidth) }
    set {
      let layer = backingLayer(of: view)
      let width = CGFloat(newValue ?? 0)
      NitroAnimationContext.performWithoutImplicitAnimations {
        layer.borderWidth = width
      }
    }
  }

  var borderColor: Double? {
    if let flipped = view as? FlippedView {
      guard let rgba = flipped.nitroBorderColor?.rgba else { return nil }
      return Double(rgba)
    }
    guard let cgColor = view.layer?.borderColor,
          let color = NSColor(cgColor: cgColor),
          let rgba = color.rgba else {
      return nil
    }
    return Double(rgba)
  }

  func setBorderColor(color: Double?) throws {
    guard let color else {
      if let flipped = view as? FlippedView {
        flipped.nitroBorderColor = nil
      } else {
        let layer = backingLayer(of: view)
        NitroAnimationContext.performWithoutImplicitAnimations {
          layer.borderColor = nil
        }
      }
      return
    }
    guard let rgba = UInt32(exactly: color) else {
      throw RuntimeError(
        "Invalid border color \(color): expected an integer between 0 and 0xffffffff in 0xRRGGBBAA format."
      )
    }
    let nsColor = NSColor(rgba: rgba)
    if let flipped = view as? FlippedView {
      flipped.nitroBorderColor = nsColor
    } else {
      let layer = backingLayer(of: view)
      NitroAnimationContext.performWithoutImplicitAnimations {
        layer.borderColor = nsColor.cgColor
      }
    }
  }

  var cornerRadius: Double {
    get { Double(backingLayer(of: view).cornerRadius) }
    set {
      let layer = backingLayer(of: view)
      let radius = CGFloat(newValue)
      NitroAnimationContext.performWithoutImplicitAnimations {
        layer.cornerRadius = radius
      }
      (view as? NativeContainerView)?.updateBackgroundGradientCorners()
    }
  }

  var maskedCorners: [Corner] {
    get {
      let mask = backingLayer(of: view).maskedCorners
      let corners: [Corner] = [.topleft, .topright, .bottomleft, .bottomright]
      return corners.filter { mask.contains($0.toCACornerMask()) }
    }
    set {
      var mask: CACornerMask = []
      for corner in newValue {
        mask.formUnion(corner.toCACornerMask())
      }
      let layer = backingLayer(of: view)
      NitroAnimationContext.performWithoutImplicitAnimations {
        layer.maskedCorners = mask
      }
      (view as? NativeContainerView)?.updateBackgroundGradientCorners()
    }
  }

  var cornerCurve: CornerCurve {
    get { CornerCurve(backingLayer(of: view).cornerCurve) }
    set {
      let layer = backingLayer(of: view)
      let curve = newValue.toCALayerCornerCurve()
      NitroAnimationContext.performWithoutImplicitAnimations {
        layer.cornerCurve = curve
      }
      (view as? NativeContainerView)?.updateBackgroundGradientCorners()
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
      if transformable.nitroTransform.translation == next {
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
    if CATransform3DEqualToTransform(layer.transform, transform) {
      return
    }
    NitroAnimationContext.performWithoutImplicitAnimations {
      layer.transform = transform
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
      if transformable.nitroTransform.scale == next {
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
  }

  var rotation: Double {
    if let transformable = view as? any TransformableView {
      return transformable.nitroTransform.rotationRadians * 180 / .pi
    }
    return fallbackTransformComponent("transform.rotation.z") * 180 / .pi
  }

  func setRotation(degrees: Double) throws {
    guard degrees.isFinite else {
      throw RuntimeError("Invalid rotation \(degrees): expected a finite number.")
    }
    let radians = degrees.truncatingRemainder(dividingBy: 360) * .pi / 180
    let normalized = atan2(sin(radians), cos(radians))
    if let transformable = view as? any TransformableView {
      if abs(transformable.nitroTransform.rotationRadians - normalized) < 1e-9 {
        return
      }
      transformable.nitroTransform.rotationRadians = normalized
      transformable.applyNitroTransform()
      return
    }
    let layer = backingLayer(of: view)
    NitroAnimationContext.performWithoutImplicitAnimations {
      layer.setValue(normalized, forKeyPath: "transform.rotation.z")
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

  func setFrame(frame: Frame) throws {
    let rect = NSRect(x: frame.x, y: frame.y, width: frame.width, height: frame.height)
    NitroAnimationContext.performWithoutImplicitAnimations {
      self.view.frame = rect
      (self.view as? any TransformableView)?.applyNitroTransform()
    }
  }

  func afterUpdate() {}

  var clipsToBounds: Bool {
    get { backingLayer(of: view).masksToBounds }
    set {
      let layer = backingLayer(of: view)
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
    view.addSubview(childView)
    child.parentReference = self
  }

  func insertBefore(child: any HybridViewSpec, beforeChild: any HybridViewSpec) throws {
    let childView = try getAllowedChildView(child: child)
    let beforeChildView = try getAllowedChildView(child: beforeChild)
    if child === beforeChild {
      return
    }
    view.addSubview(childView, positioned: .below, relativeTo: beforeChildView)
    child.parentReference = self
  }

  func removeChild(child: any HybridViewSpec) throws {
    let childView = try getAllowedChildView(child: child)
    childView.removeFromSuperview()
    child.parentReference = nil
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
