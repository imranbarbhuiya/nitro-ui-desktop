internal import AppKit
public import NitroModules

public extension View where Self: HybridViewSpec {
  func animate(
    duration: Double,
    curve: AnimationCurve,
    animations: any Callback<(), Void>
  ) throws -> any HybridAnimatorSpec {
    guard duration.isFinite && duration >= 0 else {
      throw RuntimeError("Animation duration must be a nonnegative finite number.")
    }
    return try HybridAnimator(
      timing: .curve(duration: duration, curve: curve),
      animations: animations
    )
  }

  func animateSpring(
    duration: Double,
    dampingRatio: Double,
    animations: any Callback<(), Void>
  ) throws -> any HybridAnimatorSpec {
    guard duration.isFinite && duration >= 0 else {
      throw RuntimeError("Spring animation duration must be a nonnegative finite number.")
    }
    guard dampingRatio.isFinite && dampingRatio > 0 else {
      throw RuntimeError("Spring dampingRatio must be a positive finite number.")
    }
    return try HybridAnimator(
      timing: .spring(duration: duration, dampingRatio: dampingRatio),
      animations: animations
    )
  }
}
