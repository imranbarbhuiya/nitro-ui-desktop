internal import QuartzCore

/// Interpolates a view's transform through the changes an animations block makes to it, as `UIViewPropertyAnimator`
/// does.
///
/// For each change, UIKit sets the new value and adds an animation of the difference, from `new⁻¹ · old` to the
/// identity. The differences are multiplied onto the end value in the order of the changes, so the order of
/// `setRotation` and `setScale` calls shows in the motion. Core Animation takes each difference apart into scale,
/// rotation and what is left, and interpolates those.
///
/// It departs from UIKit for the translation, which moves the view's center on a straight line here. In UIKit it is part
/// of the differences, so the center of a view that turns or scales leaves the line, by far if the view shrinks while it
/// moves, and a view with a translation swings off its place while it only turns.
struct NitroTransformInterpolation {
  /// The end value without its translation.
  private let end: CATransform3D
  private let differences: [Difference]
  private let startTranslation: SIMD3<Double>
  private let endTranslation: SIMD3<Double>

  /// Radians turned plus factors scaled by, over all changes.
  let turnAndScale: Double
  /// The distance the center moves.
  let distance: Double
  /// The largest factor a length in the view is drawn with where a change starts or ends.
  let largestScale: Double

  /// - Parameter states: The transform before the first change and after each, without the pivot.
  init(states: [CATransform3D]) {
    startTranslation = Self.translation(of: states[0])
    endTranslation = Self.translation(of: states[states.count - 1])
    let path = endTranslation - startTranslation
    distance = (path * path).sum().squareRoot()

    let states = states.map(Self.withoutTranslation)
    end = states[states.count - 1]
    differences = zip(states, states.dropFirst()).map { Difference(from: $0, to: $1) }
    let scales = states.map { state in
      SIMD2(
        (state.m11 * state.m11 + state.m12 * state.m12).squareRoot(),
        (state.m21 * state.m21 + state.m22 * state.m22).squareRoot()
      )
    }
    largestScale = scales.map { max($0.x, $0.y) }.max() ?? 1
    turnAndScale = differences.reduce(0) { $0 + abs($1.angle) }
      + zip(scales, scales.dropFirst()).reduce(0) { sum, pair in
        sum + max(abs(pair.0.x - pair.1.x), abs(pair.0.y - pair.1.y))
      }
  }

  func transform(at progress: Double) -> CATransform3D {
    var result = end
    for difference in differences {
      result = CATransform3DConcat(result, difference.transform(at: progress))
    }
    let translation = startTranslation + (endTranslation - startTranslation) * progress
    result.m41 = translation.x
    result.m42 = translation.y
    result.m43 = translation.z
    return result
  }

  private static func translation(of transform: CATransform3D) -> SIMD3<Double> {
    SIMD3(transform.m41, transform.m42, transform.m43)
  }

  private static func withoutTranslation(_ transform: CATransform3D) -> CATransform3D {
    var transform = transform
    transform.m41 = 0
    transform.m42 = 0
    transform.m43 = 0
    return transform
  }
}

/// `to⁻¹ · from`, taken apart as Core Animation does to animate it to the identity.
private struct Difference {
  /// Between -180 and 180 degrees, and it turns back to 0. For a half turn, rounding decides between the two. That is
  /// how iOS draws it; there, `presentation()` can show the other way.
  let angle: Double
  private let scaleX: Double
  private let scaleY: Double
  // What is left of the 2 by 2 matrix. Scale, rotation and this, multiplied in that order, give the matrix.
  private let remainder11: Double
  private let remainder12: Double
  private let remainder21: Double
  private let remainder22: Double
  private let scaleZ: Double

  init(from: CATransform3D, to: CATransform3D) {
    let matrix = CATransform3DConcat(CATransform3DInvert(to), from)
    scaleZ = Double(matrix.m33)
    var x1 = Double(matrix.m11)
    var x2 = Double(matrix.m12)
    var y1 = Double(matrix.m21)
    var y2 = Double(matrix.m22)
    var scaleX = (x1 * x1 + x2 * x2).squareRoot()
    var scaleY = (y1 * y1 + y2 * y2).squareRoot()
    if x1 * y2 - x2 * y1 < 0 {
      if x1 < y2 {
        scaleX = -scaleX
      } else {
        scaleY = -scaleY
      }
    }
    // An animation that is interrupted while a view flips can start from a scale of 0.
    if scaleX != 0 {
      x1 /= scaleX
      x2 /= scaleX
    }
    if scaleY != 0 {
      y1 /= scaleY
      y2 /= scaleY
    }
    self.scaleX = scaleX
    self.scaleY = scaleY
    angle = x2 == 0 && x1 < 0 ? -.pi : atan2(x2, x1)
    let cosine = scaleX == 0 ? 1 : x1
    let sine = scaleX == 0 ? 0 : x2
    remainder11 = cosine * x1 - sine * y1
    remainder12 = cosine * x2 - sine * y2
    remainder21 = sine * x1 + cosine * y1
    remainder22 = sine * x2 + cosine * y2
  }

  func transform(at progress: Double) -> CATransform3D {
    func mix(_ from: Double, _ to: Double) -> Double {
      from + (to - from) * progress
    }
    let cosine = cos(mix(angle, 0))
    let sine = sin(mix(angle, 0))
    let r11 = mix(remainder11, 1)
    let r12 = mix(remainder12, 0)
    let r21 = mix(remainder21, 0)
    let r22 = mix(remainder22, 1)
    let scaleX = mix(scaleX, 1)
    let scaleY = mix(scaleY, 1)
    var result = CATransform3DIdentity
    result.m11 = scaleX * (cosine * r11 + sine * r21)
    result.m12 = scaleX * (cosine * r12 + sine * r22)
    result.m21 = scaleY * (cosine * r21 - sine * r11)
    result.m22 = scaleY * (cosine * r22 - sine * r12)
    result.m33 = mix(scaleZ, 1)
    return result
  }
}
