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

  /// - Parameter states: The transform before the first change and after each, without the pivot.
  init(states: [CATransform3D]) {
    startTranslation = Self.translation(of: states[0])
    endTranslation = Self.translation(of: states[states.count - 1])

    let states = states.map(Self.withoutTranslation)
    end = states[states.count - 1]
    differences = zip(states, states.dropFirst()).map { Difference(from: $0, to: $1) }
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

/// `to⁻¹ · from`, which UIKit animates to the identity.
private struct Difference {
  private let parts: NitroTransformParts
  private let scaleZ: Double

  init(from: CATransform3D, to: CATransform3D) {
    let matrix = CATransform3DConcat(CATransform3DInvert(to), from)
    var parts = NitroTransformParts(matrix)
    // The angle turns back to 0. For a half turn, rounding decides whether it comes from -180 or 180 degrees. That is how
    // iOS draws it; there, `presentation()` can show the other way.
    if matrix.m12 == 0, parts.angle == .pi {
      parts.angle = -.pi
    }
    self.parts = parts
    scaleZ = Double(matrix.m33)
  }

  func transform(at progress: Double) -> CATransform3D {
    var result = parts.mixed(with: NitroTransformParts(CATransform3DIdentity), at: progress)
    result.m33 = scaleZ + (1 - scaleZ) * progress
    return result
  }
}

/// The parts Core Animation takes a transform apart into to interpolate it: scale, rotation and what is left of the 2 by 2
/// matrix. Multiplied in that order, they give the matrix.
struct NitroTransformParts {
  var scaleX: Double
  var scaleY: Double
  var angle: Double
  private let remainder11: Double
  private let remainder12: Double
  private let remainder21: Double
  private let remainder22: Double

  init(_ matrix: CATransform3D) {
    var x1 = Double(matrix.m11)
    var x2 = Double(matrix.m12)
    var y1 = Double(matrix.m21)
    var y2 = Double(matrix.m22)
    scaleX = (x1 * x1 + x2 * x2).squareRoot()
    scaleY = (y1 * y1 + y2 * y2).squareRoot()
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
    angle = atan2(x2, x1)
    let cosine = scaleX == 0 ? 1 : x1
    let sine = scaleX == 0 ? 0 : x2
    remainder11 = cosine * x1 - sine * y1
    remainder12 = cosine * x2 - sine * y2
    remainder21 = sine * x1 + cosine * y1
    remainder22 = sine * x2 + cosine * y2
  }

  /// The transform a part of the way to `other`, each part on its own. The translation is left out.
  func mixed(with other: NitroTransformParts, at progress: Double) -> CATransform3D {
    func mix(_ from: Double, _ to: Double) -> Double {
      from + (to - from) * progress
    }
    let cosine = cos(mix(angle, other.angle))
    let sine = sin(mix(angle, other.angle))
    let r11 = mix(remainder11, other.remainder11)
    let r12 = mix(remainder12, other.remainder12)
    let r21 = mix(remainder21, other.remainder21)
    let r22 = mix(remainder22, other.remainder22)
    let scaleX = mix(scaleX, other.scaleX)
    let scaleY = mix(scaleY, other.scaleY)
    var result = CATransform3DIdentity
    result.m11 = scaleX * (cosine * r11 + sine * r21)
    result.m12 = scaleX * (cosine * r12 + sine * r22)
    result.m21 = scaleY * (cosine * r21 - sine * r11)
    result.m22 = scaleY * (cosine * r22 - sine * r12)
    return result
  }

  /// Halfway between two keyframes, as Core Animation fills it in: the shorter way round, and without turning a view that
  /// is mirrored along one axis into one that is mirrored along the other.
  func filledInHalfway(to other: NitroTransformParts) -> CATransform3D {
    var start = self
    var end = other
    if (start.scaleX < 0 && end.scaleY < 0) || (start.scaleY < 0 && end.scaleX < 0) {
      start.scaleX = -start.scaleX
      start.scaleY = -start.scaleY
      start.angle += start.angle < 0 ? .pi : -.pi
    }
    if abs(start.angle - end.angle) > .pi {
      end.angle += start.angle > end.angle ? 2 * .pi : -2 * .pi
    }
    return start.mixed(with: end, at: 0.5)
  }
}
