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

/// Adopted by AppKit views whose backing `CALayer` carries a center-pivoted `NitroTransformState`.
public protocol TransformableView: NSView {
  var nitroTransform: NitroTransformState { get set }
  func applyNitroTransform()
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

    // `view.convert` already accounts for `bounds.origin`; undo it before inverting `layer.transform`
    // which operates in layer coordinates `(0..width, 0..height)`.
    let layerPoint = CGPoint(
      x: preTransform.x - view.bounds.origin.x,
      y: preTransform.y - view.bounds.origin.y
    )
    guard let inverse = invertAffine(affineTransform(from: transform)) else {
      return nil
    }
    let unTransformed = layerPoint.applying(inverse)
    return NSPoint(
      x: unTransformed.x + view.bounds.origin.x,
      y: unTransformed.y + view.bounds.origin.y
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

  /// Converts a window-space `NSEvent.locationInWindow` into `view.bounds`, accounting for all
  /// ancestor/self transforms and scroll offsets.
  static func convertWindowPoint(_ windowPoint: NSPoint, to view: NSView) -> NSPoint? {
    guard let contentView = view.window?.contentView else {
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

    var point = contentView.convert(windowPoint, from: nil)
    // Walk from child of contentView down to `view`.
    for child in chain.dropLast().reversed() {
       let (bounds, origin, transform) = activeGeometry(of: child)
       var relative = CGPoint(x: point.x - origin.x, y: point.y - origin.y)
+      // `frame.origin` is the corner nearest the parent's y origin: the top in a flipped parent, the
+      // bottom in an unflipped one (such as `NSTabViewController.view`). When the child runs the other way, measure
+      // y from its other edge, as `NSView.convert(_:from:)` does.
+      if let parent = child.superview, parent.isFlipped != child.isFlipped {
+        relative.y = bounds.height - relative.y
+      }
       if !CATransform3DIsIdentity(transform) {
         guard let inverse = invertAffine(affineTransform(from: transform)) else {
           return nil
        }
        relative = relative.applying(inverse)
      }
      point = NSPoint(x: relative.x + bounds.origin.x, y: relative.y + bounds.origin.y)
    }
    return point
  }

  /// Computes `view`'s axis-aligned bounding box in window content coordinates, or relative to
  /// its topmost ancestor when detached from a window, including transforms, scroll offsets, and
  /// active presentation layers.
  static func frameInWindow(of view: NSView) -> Frame {
    let targetView: NSView
    if let contentView = view.window?.contentView {
      targetView = contentView
    } else {
      var top: NSView = view
      while let parent = top.superview {
        top = parent
      }
      targetView = top
    }

    let initialBounds = activeGeometry(of: view).bounds
    var corners = [
      CGPoint(x: initialBounds.minX, y: initialBounds.minY),
      CGPoint(x: initialBounds.maxX, y: initialBounds.minY),
      CGPoint(x: initialBounds.minX, y: initialBounds.maxY),
      CGPoint(x: initialBounds.maxX, y: initialBounds.maxY),
    ]

    var current: NSView = view
    while current !== targetView {
       let (bounds, origin, transform) = activeGeometry(of: current)
       let affine = CATransform3DIsIdentity(transform) ? nil : affineTransform(from: transform)
+      // The inverse of the flip in `convertWindowPoint`: when `current` and its superview run y in
+      // opposite directions, measure from the other edge before adding `frame.origin`.
+      let flipsY = current.superview.map { $0.isFlipped != current.isFlipped } ?? false
       for index in corners.indices {
         var pt = CGPoint(x: corners[index].x - bounds.origin.x, y: corners[index].y - bounds.origin.y)
         if let affine {
           pt = pt.applying(affine)
         }
+        if flipsY {
+          pt.y = bounds.height - pt.y
+        }
         corners[index] = CGPoint(x: pt.x + origin.x, y: pt.y + origin.y)
       }
       guard let parent = current.superview else {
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
