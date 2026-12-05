internal import AppKit

/// Which scroll view handles a scroll-wheel event.
enum NitroScrollEventTarget {
  /// The scroll view that received the event.
  case this
  /// The enclosing responder, usually an outer scroll view.
  case enclosing
}

/// Picks one scroll view per trackpad gesture, like AppKit does for nested scroll views.
///
/// AppKit's scroll views expect every event of a gesture (`mayBegin`, `began`, `changed`, `ended`) and
/// the momentum events after it. Deciding per event sends finger jitter and zero-delta events
/// (`mayBegin`, `ended`) to the outer scroll view, so the inner one never sees the gesture end and
/// drops its momentum. The router holds events until the fingers have moved a few points, picks the
/// predominant axis, and sends the whole gesture and its momentum to the scroll view that can
/// scroll along that axis.
struct NitroScrollGestureRouter {
  /// Finger travel needed before the axis is picked, so a slightly diagonal start doesn't pick the
  /// wrong axis.
  private static let axisLockDistance: CGFloat = 3

  private var target: NitroScrollEventTarget?
  private var pending: [NSEvent] = []
  private var pendingDistanceX: CGFloat = 0
  private var pendingDistanceY: CGFloat = 0

  /// Returns the events to deliver now and where to send them, or `nil` for a mouse wheel event
  /// without phases, which the caller handles itself.
  mutating func route(
    _ event: NSEvent,
    canScrollVertically: Bool,
    canScrollHorizontally: Bool
  ) -> (target: NitroScrollEventTarget, events: [NSEvent])? {
    let phase = event.phase
    if phase.isEmpty {
      let momentum = event.momentumPhase
      guard !momentum.isEmpty else { return nil }
      let momentumTarget = target ?? Self.target(
        vertical: abs(event.scrollingDeltaY) >= abs(event.scrollingDeltaX),
        canScrollVertically: canScrollVertically,
        canScrollHorizontally: canScrollHorizontally
      )
      target = momentum.contains(.ended) || momentum.contains(.cancelled) ? nil : momentumTarget
      return (momentumTarget, [event])
    }

    if phase.contains(.mayBegin) || phase.contains(.began) {
      target = nil
      // Keep a buffered `mayBegin` for the `began` that follows it.
      if phase.contains(.mayBegin) || pending.contains(where: { !$0.phase.contains(.mayBegin) }) {
        clearPending()
      }
    }
    if let target {
      return (target, [event])
    }

    pending.append(event)
    pendingDistanceX += abs(event.scrollingDeltaX)
    pendingDistanceY += abs(event.scrollingDeltaY)
    let isEnding = phase.contains(.ended) || phase.contains(.cancelled)
    guard isEnding || max(pendingDistanceX, pendingDistanceY) >= Self.axisLockDistance else {
      return (.this, [])
    }
    let moved = pendingDistanceX > 0 || pendingDistanceY > 0
    let decided = moved
      ? Self.target(
        vertical: pendingDistanceY >= pendingDistanceX,
        canScrollVertically: canScrollVertically,
        canScrollHorizontally: canScrollHorizontally
      )
      : .this
    target = decided
    let events = pending
    clearPending()
    return (decided, events)
  }

  private mutating func clearPending() {
    pending.removeAll()
    pendingDistanceX = 0
    pendingDistanceY = 0
  }

  private static func target(
    vertical: Bool,
    canScrollVertically: Bool,
    canScrollHorizontally: Bool
  ) -> NitroScrollEventTarget {
    (vertical ? canScrollVertically : canScrollHorizontally) ? .this : .enclosing
  }
}
