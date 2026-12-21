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
    pivot: NitroTransformPivot?,
    readToValue: @escaping () -> Any?,
    syncModel: @escaping (Any?) -> Void
  )

  /// Whether this block already changed `keyPath`, or an earlier animation of it is still running.
  func isAnimating(layer: CALayer, keyPath: String) -> Bool
}

extension NitroAnimationSession {
  /// Records a change of any property other than a center-pivoted transform.
  func recordLayerChange(
    layer: CALayer,
    keyPath: String,
    fromValue: Any?,
    readToValue: @escaping () -> Any?,
    syncModel: @escaping (Any?) -> Void
  ) {
    recordLayerChange(
      layer: layer,
      keyPath: keyPath,
      fromValue: fromValue,
      pivot: nil,
      readToValue: readToValue,
      syncModel: syncModel
    )
  }
}

/// Lets in-process tests inspect active animations.
@_spi(Testing) public enum NitroAnimationDiagnostics {
  @MainActor
  public static var activeAnimationCount: Int {
    NitroAnimationRegistry.activeCount
  }
}
