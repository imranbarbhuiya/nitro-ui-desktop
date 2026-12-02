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
        backingLayer(of: view).backgroundColor = nil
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
      backingLayer(of: view).backgroundColor = nsColor.cgColor
    }
  }

  var opacity: Double {
    get { Double(view.alphaValue) }
    set { view.alphaValue = CGFloat(newValue) }
  }

  func setHidden(hidden: Bool) {
    view.isHidden = hidden
  }

  var borderWidth: Double? {
    get { Double(backingLayer(of: view).borderWidth) }
    set { backingLayer(of: view).borderWidth = CGFloat(newValue ?? 0) }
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
        backingLayer(of: view).borderColor = nil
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
      backingLayer(of: view).borderColor = nsColor.cgColor
    }
  }

  var cornerRadius: Double {
    get { Double(backingLayer(of: view).cornerRadius) }
    set {
      backingLayer(of: view).cornerRadius = CGFloat(newValue)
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
      backingLayer(of: view).maskedCorners = mask
      (view as? NativeContainerView)?.updateBackgroundGradientCorners()
    }
  }

  var cornerCurve: CornerCurve {
    get { CornerCurve(backingLayer(of: view).cornerCurve) }
    set {
      backingLayer(of: view).cornerCurve = newValue.toCALayerCornerCurve()
      (view as? NativeContainerView)?.updateBackgroundGradientCorners()
    }
  }

  var translation: Point3D {
    let transform = backingLayer(of: view).transform
    return Point3D(x: Double(transform.m41), y: Double(transform.m42), z: Double(transform.m43))
  }

  func setTranslation(x: Double, y: Double, z: Double) throws {
    guard x.isFinite && y.isFinite && z.isFinite else {
      throw RuntimeError("Invalid translation (\(x), \(y), \(z)): expected finite numbers.")
    }
    let layer = backingLayer(of: view)
    var transform = layer.transform
    transform.m41 = CGFloat(x)
    transform.m42 = CGFloat(y)
    transform.m43 = CGFloat(z)
    if CATransform3DEqualToTransform(layer.transform, transform) {
      return
    }
    layer.transform = transform
  }

  private func transformComponent(_ keyPath: String) -> Double {
    (backingLayer(of: view).value(forKeyPath: keyPath) as? NSNumber)?.doubleValue ?? 0
  }

  var scale: Point3D {
    return Point3D(
      x: transformComponent("transform.scale.x"),
      y: transformComponent("transform.scale.y"),
      z: transformComponent("transform.scale.z")
    )
  }

  func setScale(x: Double, y: Double, z: Double) throws {
    guard x.isFinite && y.isFinite && z.isFinite else {
      throw RuntimeError("Invalid scale (\(x), \(y), \(z)): expected finite numbers.")
    }
    let layer = backingLayer(of: view)
    layer.setValue(x, forKeyPath: "transform.scale.x")
    layer.setValue(y, forKeyPath: "transform.scale.y")
    layer.setValue(z, forKeyPath: "transform.scale.z")
  }

  var rotation: Double {
    transformComponent("transform.rotation.z") * 180 / .pi
  }

  func setRotation(degrees: Double) throws {
    guard degrees.isFinite else {
      throw RuntimeError("Invalid rotation \(degrees): expected a finite number.")
    }
    let radians = degrees.truncatingRemainder(dividingBy: 360) * .pi / 180
    backingLayer(of: view).setValue(radians, forKeyPath: "transform.rotation.z")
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
    if let contentView = view.window?.contentView {
      let rect = view.convert(view.bounds, to: contentView)
      return Frame(
        x: Double(rect.minX),
        y: Double(rect.minY),
        width: Double(rect.width),
        height: Double(rect.height)
      )
    }
    return getFrame()
  }

  func setFrame(frame: Frame) throws {
    view.frame = NSRect(x: frame.x, y: frame.y, width: frame.width, height: frame.height)
  }

  func afterUpdate() {}

  var clipsToBounds: Bool {
    get { backingLayer(of: view).masksToBounds }
    set { backingLayer(of: view).masksToBounds = newValue }
  }

  var isUserInteractionEnabled: Bool {
    get { (view as? FlippedView)?.isUserInteractionEnabled ?? true }
    set { (view as? FlippedView)?.isUserInteractionEnabled = newValue }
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
