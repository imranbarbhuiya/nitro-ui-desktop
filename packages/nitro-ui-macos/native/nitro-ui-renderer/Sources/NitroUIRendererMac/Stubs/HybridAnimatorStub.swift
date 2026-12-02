public import NitroModules

final class HybridAnimator: HybridAnimatorSpec {
  override init() throws {
    throw RuntimeError("Animator is not implemented on macOS yet.")
  }

  func startAnimation(afterDelay: Double?) throws {
    throw RuntimeError("Animator is not implemented on macOS yet.")
  }

  func pauseAnimation() throws {
    throw RuntimeError("Animator is not implemented on macOS yet.")
  }

  func stopAnimation(withoutFinishing: Bool?) throws {
    throw RuntimeError("Animator is not implemented on macOS yet.")
  }
}

public extension View {
  func animate(
    duration: Double,
    curve: AnimationCurve,
    animations: any Callback<(), Void>
  ) throws -> any HybridAnimatorSpec {
    throw RuntimeError("View.animate is not implemented on macOS yet.")
  }

  func animateSpring(
    duration: Double,
    dampingRatio: Double,
    animations: any Callback<(), Void>
  ) throws -> any HybridAnimatorSpec {
    throw RuntimeError("View.animateSpring is not implemented on macOS yet.")
  }
}
