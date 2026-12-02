internal import AppKit
internal import QuartzCore

/// Coordinates implicit Core Animation suppression outside `View.animate` / `View.animateSpring`
/// and tracks active animation blocks. All renderer mutations execute on the main thread.
enum NitroAnimationContext {
  nonisolated(unsafe) static var activeSession: (any NitroAnimationSession)?

  static var isAnimating: Bool {
    activeSession != nil
  }

  static func performWithoutImplicitAnimations(_ body: () -> Void) {
    if isAnimating {
      body()
      return
    }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    body()
    CATransaction.commit()
  }
}

/// Captures layer animations recorded inside `View.animate` / `View.animateSpring`.
protocol NitroAnimationSession: AnyObject {
  func recordLayerChange(
    layer: CALayer,
    keyPath: String,
    fromValue: Any?,
    toValue: Any?,
    applyFinal: @escaping () -> Void
  )
}
