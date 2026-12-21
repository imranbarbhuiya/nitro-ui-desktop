internal import QuartzCore

/// Interpolates between two transforms the way `UIViewPropertyAnimator` does.
///
/// UIKit sets the end value and adds an animation of the difference, from `to⁻¹ · from` to the identity. Core Animation
/// takes that difference apart into scale, rotation and what is left, and interpolates each. So a view that turns and
/// moves follows an arc, and a half turn goes the way the difference turns back to 0.
struct NitroTransformInterpolation {
  /// The parts of an affine transform. Multiplied in the order scale, rotation, remainder, they give its 2 by 2 matrix.
  private struct Parts {
    var scaleX = 1.0
    var scaleY = 1.0
    var angle = 0.0
    var remainder11 = 1.0
    var remainder12 = 0.0
    var remainder21 = 0.0
    var remainder22 = 1.0
  }

  private let to: CATransform3D
  private let difference: CATransform3D
  private let start: Parts

  init(from: CATransform3D, to: CATransform3D) {
    self.to = to
    difference = CATransform3DConcat(CATransform3DInvert(to), from)

    var parts = Parts()
    var x1 = Double(difference.m11)
    var x2 = Double(difference.m12)
    var y1 = Double(difference.m21)
    var y2 = Double(difference.m22)
    parts.scaleX = (x1 * x1 + x2 * x2).squareRoot()
    parts.scaleY = (y1 * y1 + y2 * y2).squareRoot()
    if x1 * y2 - x2 * y1 < 0 {
      if x1 < y2 {
        parts.scaleX = -parts.scaleX
      } else {
        parts.scaleY = -parts.scaleY
      }
    }
    // An animation that is interrupted while a view flips can start from a scale of 0.
    if parts.scaleX != 0 {
      x1 /= parts.scaleX
      x2 /= parts.scaleX
    }
    if parts.scaleY != 0 {
      y1 /= parts.scaleY
      y2 /= parts.scaleY
    }
    // Between -180 and 180 degrees, and it turns back to 0. For a half turn, rounding decides between the two. That is how
    // iOS draws it; there, `presentation()` can show the other way.
    parts.angle = x2 == 0 && x1 < 0 ? -.pi : atan2(x2, x1)
    let cosine = parts.scaleX == 0 ? 1 : x1
    let sine = parts.scaleX == 0 ? 0 : x2
    parts.remainder11 = cosine * x1 - sine * y1
    parts.remainder12 = cosine * x2 - sine * y2
    parts.remainder21 = sine * x1 + cosine * y1
    parts.remainder22 = sine * x2 + cosine * y2

    start = parts
  }

  func transform(at progress: Double) -> CATransform3D {
    func mix(_ from: Double, _ to: Double) -> Double {
      from + (to - from) * progress
    }
    let angle = mix(start.angle, 0)
    let r11 = mix(start.remainder11, 1)
    let r12 = mix(start.remainder12, 0)
    let r21 = mix(start.remainder21, 0)
    let r22 = mix(start.remainder22, 1)
    let scaleX = mix(start.scaleX, 1)
    let scaleY = mix(start.scaleY, 1)
    var result = CATransform3DIdentity
    result.m11 = scaleX * (cos(angle) * r11 + sin(angle) * r21)
    result.m12 = scaleX * (cos(angle) * r12 + sin(angle) * r22)
    result.m21 = scaleY * (cos(angle) * r21 - sin(angle) * r11)
    result.m22 = scaleY * (cos(angle) * r22 - sin(angle) * r12)
    result.m33 = mix(difference.m33, 1)
    result.m41 = mix(difference.m41, 0)
    result.m42 = mix(difference.m42, 0)
    result.m43 = mix(difference.m43, 0)
    return CATransform3DConcat(to, result)
  }
}
