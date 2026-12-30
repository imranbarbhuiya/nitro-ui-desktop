internal import AppKit
internal import QuartzCore

/// Coordinates implicit Core Animation suppression outside `View.animate` / `View.animateSpring`
/// and tracks active animation blocks. All renderer mutations execute on the main thread.
enum NitroAnimationContext {
  nonisolated(unsafe) private(set) static var activeSession: HybridAnimator?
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

  /// Records the changes `body` makes for `session`. A size listener, or the React layout effect it causes, can start
  /// an animation while a layout pass applies frames. The animation records its own changes even then.
  static func performRecording(for session: HybridAnimator, _ body: () throws -> Void) rethrows {
    let previousSession = activeSession
    let previousDepth = suppressRecordingDepth
    activeSession = session
    suppressRecordingDepth = 0
    defer {
      activeSession = previousSession
      suppressRecordingDepth = previousDepth
    }
    try body()
  }
}

/// Lets in-process tests inspect active animations.
@_spi(Testing) public enum NitroAnimationDiagnostics {
  @MainActor
  public static var activeAnimationCount: Int {
    NitroAnimationRegistry.activeCount
  }
}
