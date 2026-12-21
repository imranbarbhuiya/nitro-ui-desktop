public import AppKit
internal import QuartzCore

/// Adopted by AppKit views that support NitroUI's `isUserInteractionEnabled` semantics.
public protocol InteractionControllableView: NSView {
  var isUserInteractionEnabled: Bool { get set }
}

/// Independent transform components stored per view so scale/rotation always pivot around
/// the view's center across resizes and zero-scale recovery.
public struct NitroTransformState: Equatable {
  public var translation: Point3D = Point3D(x: 0, y: 0, z: 0)
  public var scale: Point3D = Point3D(x: 1, y: 1, z: 1)
  public var rotationRadians: Double = 0

  public init() {}

  public var isIdentity: Bool {
    translation.x == 0 && translation.y == 0 && translation.z == 0
      && scale.x == 1 && scale.y == 1 && scale.z == 1
      && rotationRadians == 0
  }

  /// The same transform seen in a space whose y axis points the other way: the vertical move and the rotation change
  /// direction, and the scale about the center stays.
  var mirroredVertically: NitroTransformState {
    var state = self
    state.translation = Point3D(x: translation.x, y: -translation.y, z: translation.z)
    state.rotationRadians = -rotationRadians
    return state
  }

  public func makeCATransform3D(for size: CGSize) -> CATransform3D {
    if isIdentity {
      return CATransform3DIdentity
    }
    let cx = size.width / 2
    let cy = size.height / 2
    var transform = CATransform3DMakeTranslation(-cx, -cy, 0)
    if scale.x != 1 || scale.y != 1 || (translation.z != 0 && scale.z != 1) {
      let zScale: CGFloat = translation.z != 0 ? CGFloat(scale.z) : 1
      transform = CATransform3DConcat(
        transform,
        CATransform3DMakeScale(CGFloat(scale.x), CGFloat(scale.y), zScale)
      )
    }
    if rotationRadians != 0 {
      transform = CATransform3DConcat(
        transform,
        CATransform3DMakeRotation(CGFloat(rotationRadians), 0, 0, 1)
      )
    }
    transform = CATransform3DConcat(
      transform,
      CATransform3DMakeTranslation(
        cx + CGFloat(translation.x),
        cy + CGFloat(translation.y),
        CGFloat(translation.z)
      )
    )
    return transform
  }

  /// Reconstructs independent translation, scale, and rotation components from a
  /// center-pivoted `CATransform3D` (for example, when freezing an interrupted animation).
  public static func from(
    caTransform3D matrix: CATransform3D,
    size: CGSize,
    previous: NitroTransformState
  ) -> NitroTransformState {
    let cx = Double(size.width) / 2
    let cy = Double(size.height) / 2
    let m11 = Double(matrix.m11)
    let m12 = Double(matrix.m12)
    let m21 = Double(matrix.m21)
    let m22 = Double(matrix.m22)

    let tx = (m11 * cx + m21 * cy + Double(matrix.m41)) - cx
    let ty = (m12 * cx + m22 * cy + Double(matrix.m42)) - cy
    let tz = Double(matrix.m43)

    var sx = hypot(m11, m12)
    var sy = hypot(m21, m22)
    let determinant = m11 * m22 - m12 * m21
    if determinant < 0 {
      if previous.scale.y < 0 && previous.scale.x >= 0 {
        sy = -sy
      } else {
        sx = -sx
      }
    }

    let rotationRadians: Double
    if abs(sx) > 1e-9 {
      rotationRadians = atan2(m12 / sx, m11 / sx)
    } else if abs(sy) > 1e-9 {
      rotationRadians = atan2(-m21 / sy, m22 / sy)
    } else {
      rotationRadians = previous.rotationRadians
    }

    let sz = abs(Double(matrix.m33)) > 1e-9 ? Double(matrix.m33) : previous.scale.z
    var state = NitroTransformState()
    state.translation = Point3D(x: tx, y: ty, z: tz)
    state.scale = Point3D(x: sx, y: sy, z: sz)
    state.rotationRadians = rotationRadians
    return state
  }
}

/// How an animation of a center-pivoted `layer.transform` turns about the view's center.
///
/// AppKit keeps a view's layer anchored at its corner, so the pivot is part of the matrix. Core Animation interpolates
/// a matrix's translation and rotation separately, which would move the center on the way. On iOS the layer is anchored
/// at its center and the matrix carries no pivot, so the animation runs that matrix between two others that move the
/// pivot to the origin and back.
struct NitroTransformPivot {
  /// The view's size where the animation starts and where it ends.
  var fromSize: CGSize
  var toSize: CGSize
  /// Whether the layer's transform is mirrored (see `TransformableView.isLayerTransformMirrored`). iOS's matrix isn't,
  /// so that a half turn, which Core Animation could run either way, goes the same way under every superview.
  let isMirrored: Bool

  /// Matrices that are multiplied in this order to give `layer.transform`.
  typealias Factors = (toOrigin: CATransform3D, transform: CATransform3D, fromOrigin: CATransform3D)

  /// Returns nil when only the translation differs. Interpolating `layer.transform` itself is then exact.
  func factors(from: CATransform3D, to: CATransform3D) -> (from: Factors, to: Factors)? {
    guard !CATransform3DEqualToTransform(Self.withoutTranslation(from), Self.withoutTranslation(to)) else { return nil }
    return (factors(of: from, size: fromSize), factors(of: to, size: toSize))
  }

  private func factors(of matrix: CATransform3D, size: CGSize) -> Factors {
    let orientation = CATransform3DMakeScale(1, isMirrored ? -1 : 1, 1)
    let toOrigin = CATransform3DConcat(
      CATransform3DMakeTranslation(-size.width / 2, -size.height / 2, 0),
      orientation
    )
    let fromOrigin = CATransform3DConcat(
      orientation,
      CATransform3DMakeTranslation(size.width / 2, size.height / 2, 0)
    )
    let transform = CATransform3DConcat(CATransform3DConcat(fromOrigin, matrix), toOrigin)
    return (toOrigin, transform, fromOrigin)
  }

  private static func withoutTranslation(_ matrix: CATransform3D) -> CATransform3D {
    var matrix = matrix
    matrix.m41 = 0
    matrix.m42 = 0
    matrix.m43 = 0
    return matrix
  }
}

/// Adopted by AppKit views whose backing `CALayer` carries a center-pivoted `NitroTransformState`.
public protocol TransformableView: NSView {
  var nitroTransform: NitroTransformState { get set }
  /// Whether `layer.transform` is for a superview that is not flipped. It keeps its value while the view has no
  /// superview. `mirrorLayerTransformIfNeeded(movingTo:)` sets it.
  var isLayerTransformMirrored: Bool { get set }
  func applyNitroTransform()
}

/// `nitroTransform` is in iOS's orientation, with y growing down. Core Animation applies `layer.transform` in the
/// superview's orientation, so under a superview that is not flipped the layer gets the mirrored transform.
extension TransformableView {
  func makeLayerTransform() -> CATransform3D {
    let state = isLayerTransformMirrored ? nitroTransform.mirroredVertically : nitroTransform
    return state.makeCATransform3D(for: bounds.size)
  }

  /// Reads `nitroTransform` back from a value of `layer.transform`, such as that of an interrupted animation.
  private func setNitroTransform(fromLayerTransform matrix: CATransform3D) {
    let mirrored = isLayerTransformMirrored
    let state = NitroTransformState.from(
      caTransform3D: matrix,
      size: bounds.size,
      previous: mirrored ? nitroTransform.mirroredVertically : nitroTransform
    )
    nitroTransform = mirrored ? state.mirroredVertically : state
  }

  /// Records the change of `layer.transform` from `fromValue`, shown at `fromSize`, to its model value.
  func recordTransformChange(
    in session: any NitroAnimationSession,
    layer: CALayer,
    fromValue: Any?,
    fromSize: CGSize
  ) {
    let target = layer.transform
    session.recordLayerChange(
      layer: layer,
      keyPath: "transform",
      fromValue: fromValue,
      pivot: NitroTransformPivot(fromSize: fromSize, toSize: bounds.size, isMirrored: isLayerTransformMirrored),
      readToValue: { [weak layer] in NSValue(caTransform3D: layer?.transform ?? target) },
      syncModel: { [weak self, weak layer] value in
        guard let self, let layer, let matrix = (value as? NSValue)?.caTransform3DValue else { return }
        self.setNitroTransform(fromLayerTransform: matrix)
        layer.transform = matrix
      }
    )
  }

  /// Call from `viewWillMove(toSuperview:)`. When the new superview has the other orientation, a running transform
  /// animation ends, because its values are in the old one, and the layer gets the transform for the new one. That
  /// happens before the move so that a move inside an animations block doesn't animate from one to the other.
  /// A view that leaves its superview keeps the orientation, so it can return to one like it with its animation.
  func mirrorLayerTransformIfNeeded(movingTo newSuperview: NSView?) {
    guard let newSuperview, newSuperview.isFlipped == isLayerTransformMirrored else { return }
    isLayerTransformMirrored = !newSuperview.isFlipped
    guard let layer else { return }
    NitroAnimationRegistry.finishAnimation(on: layer, keyPath: "transform")
    guard !nitroTransform.isIdentity else { return }
    NitroAnimationContext.performWithoutImplicitAnimations {
      layer.transform = self.makeLayerTransform()
    }
  }
}

/// Shared transform-aware geometry and hit testing helpers for AppKit views.
enum NitroViewGeometry {
  private static func activeGeometry(
    of view: NSView
  ) -> (bounds: CGRect, origin: CGPoint, transform: CATransform3D) {
    if let layer = view.layer,
       let keys = layer.animationKeys(),
       !keys.isEmpty,
       let presentation = layer.presentation() {
      return (presentation.bounds, presentation.position, presentation.transform)
    }
    let transform = view.layer?.transform ?? CATransform3DIdentity
    return (view.bounds, view.frame.origin, transform)
  }

  private static func affineTransform(from transform: CATransform3D) -> CGAffineTransform {
    return CATransform3DGetAffineTransform(transform)
  }

  private static func invertAffine(_ affine: CGAffineTransform) -> CGAffineTransform? {
    let determinant = affine.a * affine.d - affine.b * affine.c
    guard determinant.isFinite, abs(determinant) > 1e-12 else {
      return nil
    }
    return affine.inverted()
  }

  /// Whether `view` and its superview disagree on `isFlipped`. Core Animation then flips the view's content within
  /// its bounds first and applies `layer.transform` to the result.
  private static func flipsYInSuperview(_ view: NSView) -> Bool {
    guard let superview = view.superview else { return false }
    return superview.isFlipped != view.isFlipped
  }

  /// Converts a point in `view.superview` coordinates into `view.bounds`, accounting for `layer.transform`.
  static func convertFromSuperview(_ point: NSPoint, in view: NSView) -> NSPoint? {
    let preTransform: NSPoint
    if let superview = view.superview {
      preTransform = view.convert(point, from: superview)
    } else {
      preTransform = point
    }

    let (_, _, transform) = activeGeometry(of: view)
    if CATransform3DIsIdentity(transform) {
      return preTransform
    }

    // `view.convert` already applied the flip and `bounds.origin`. Undo both before inverting `layer.transform`,
    // which Core Animation applies last, in the superview's orientation.
    let flipsY = flipsYInSuperview(view)
    let height = view.bounds.height
    var point = CGPoint(
      x: preTransform.x - view.bounds.origin.x,
      y: preTransform.y - view.bounds.origin.y
    )
    if flipsY {
      point.y = height - point.y
    }
    guard let inverse = invertAffine(affineTransform(from: transform)) else {
      return nil
    }
    point = point.applying(inverse)
    if flipsY {
      point.y = height - point.y
    }
    return NSPoint(
      x: point.x + view.bounds.origin.x,
      y: point.y + view.bounds.origin.y
    )
  }

  /// Transform-aware hit testing that respects `isUserInteractionEnabled`, `isHidden`, `alphaValue`,
  /// `masksToBounds`, and subview z-order.
  static func hitTest(
    _ view: NSView,
    point: NSPoint,
    isUserInteractionEnabled: Bool
  ) -> NSView? {
    guard isUserInteractionEnabled, !view.isHidden, view.alphaValue > 0.01 else {
      return nil
    }
    guard let localPoint = convertFromSuperview(point, in: view) else {
      return nil
    }
    if view.layer?.masksToBounds == true && !view.bounds.contains(localPoint) {
      return nil
    }
    for subview in view.subviews.reversed() {
      if let hit = subview.hitTest(localPoint) {
        return hit
      }
    }
    return view.bounds.contains(localPoint) ? view : nil
  }

  /// How a view's bounds map to its superview's coordinates.
  private struct Placement {
    let bounds: CGRect
    let origin: CGPoint
    let transform: CATransform3D
    let flipsY: Bool

    /// The placement as the view is drawn, including running animations.
    init(of view: NSView) {
      (bounds, origin, transform) = NitroViewGeometry.activeGeometry(of: view)
      flipsY = NitroViewGeometry.flipsYInSuperview(view)
    }

    /// The placement AppKit gives the view, without `layer.transform`.
    init(untransformed view: NSView) {
      bounds = view.bounds
      origin = view.frame.origin
      transform = CATransform3DIdentity
      flipsY = NitroViewGeometry.flipsYInSuperview(view)
    }

    func convertToSuperview(_ point: CGPoint) -> CGPoint {
      var result = CGPoint(x: point.x - bounds.origin.x, y: point.y - bounds.origin.y)
      if flipsY {
        result.y = bounds.height - result.y
      }
      if !CATransform3DIsIdentity(transform) {
        result = result.applying(NitroViewGeometry.affineTransform(from: transform))
      }
      return CGPoint(x: result.x + origin.x, y: result.y + origin.y)
    }

    func convertFromSuperview(_ point: CGPoint) -> CGPoint? {
      var result = CGPoint(x: point.x - origin.x, y: point.y - origin.y)
      if !CATransform3DIsIdentity(transform) {
        guard let inverse = NitroViewGeometry.invertAffine(NitroViewGeometry.affineTransform(from: transform)) else {
          return nil
        }
        result = result.applying(inverse)
      }
      if flipsY {
        result.y = bounds.height - result.y
      }
      return CGPoint(x: result.x + bounds.origin.x, y: result.y + bounds.origin.y)
    }
  }

  /// Converts a window-space `NSEvent.locationInWindow` into `view.bounds`, accounting for the transforms of the view
  /// and all its ancestors, the window's `contentView` included, and for scroll offsets.
  static func convertWindowPoint(_ windowPoint: NSPoint, to view: NSView) -> NSPoint? {
    guard let contentView = view.window?.contentView, let windowFrameView = contentView.superview else {
      return nil
    }
    var chain: [NSView] = []
    var cursor: NSView? = view
    while let node = cursor {
      chain.append(node)
      if node === contentView {
        break
      }
      cursor = node.superview
    }
    guard chain.last === contentView else {
      return nil
    }

    var point = windowFrameView.convert(windowPoint, from: nil)
    // Walk from `contentView` down to `view`.
    for node in chain.reversed() {
      guard let converted = Placement(of: node).convertFromSuperview(point) else {
        return nil
      }
      point = converted
    }
    return point
  }

  /// Computes `view`'s axis-aligned bounding box in window content coordinates, or relative to
  /// its topmost ancestor when detached from a window, including transforms, scroll offsets, and
  /// active presentation layers. Window content coordinates are those of the `contentView` before its own transform,
  /// so they don't move with it.
  static func frameInWindow(of view: NSView) -> Frame {
    let contentView = view.window?.contentView
    let initialBounds = activeGeometry(of: view).bounds
    var corners = [
      CGPoint(x: initialBounds.minX, y: initialBounds.minY),
      CGPoint(x: initialBounds.maxX, y: initialBounds.minY),
      CGPoint(x: initialBounds.minX, y: initialBounds.maxY),
      CGPoint(x: initialBounds.maxX, y: initialBounds.maxY),
    ]

    var current: NSView = view
    while let parent = current.superview {
      let placement = Placement(of: current)
      corners = corners.map(placement.convertToSuperview)
      if current === contentView {
        corners = corners.compactMap(Placement(untransformed: current).convertFromSuperview)
        break
      }
      current = parent
    }

    let minX = corners.map(\.x).min() ?? 0
    let maxX = corners.map(\.x).max() ?? 0
    let minY = corners.map(\.y).min() ?? 0
    let maxY = corners.map(\.y).max() ?? 0
    return Frame(
      x: Double(minX),
      y: Double(minY),
      width: Double(maxX - minX),
      height: Double(maxY - minY)
    )
  }
}
