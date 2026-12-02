internal import AppKit
internal import QuartzCore

/// Coordinates implicit Core Animation suppression outside `View.animate` / `View.animateSpring`
/// and tracks active animation blocks. All renderer mutations execute on the main thread.
enum NitroAnimationContext {
  nonisolated(unsafe) static var activeSession: (any NitroAnimationSession)?
  nonisolated(unsafe) private static var suppressRecordingDepth: Int = 0

  static var isAnimating: Bool {
    activeSession != nil && suppressRecordingDepth == 0
  }

  /// Disables Core Animation implicit actions while applying direct model changes.
  static func performWithoutImplicitAnimations(_ body: () -> Void) {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    body()
    CATransaction.commit()
  }

  /// Applies model state while suppressing both implicit Core Animation actions and
  /// re-entrant animation session recording.
  static func performApplyingModel(_ body: () -> Void) {
    suppressRecordingDepth += 1
    defer { suppressRecordingDepth -= 1 }
    performWithoutImplicitAnimations(body)
  }
}

/// Captures layer animations recorded inside `View.animate` / `View.animateSpring`.
protocol NitroAnimationSession: AnyObject {
  func currentPresentedValue(
    for layer: CALayer,
    keyPath: String,
    fallback: () -> Any?
  ) -> Any?

  func recordLayerChange(
    layer: CALayer,
    keyPath: String,
    fromValue: Any?,
    readToValue: @escaping () -> Any?,
    syncModel: @escaping (Any?) -> Void
  )
}

/// Public diagnostics surface for inspecting active animations in tests.
public enum NitroAnimationDiagnostics {
  @MainActor
  public static var activeAnimationCount: Int {
    NitroAnimationRegistry.activeCount
  }
}
