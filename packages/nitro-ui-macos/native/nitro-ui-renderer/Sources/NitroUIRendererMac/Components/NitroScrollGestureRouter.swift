internal import AppKit

/// Which scroll view handles a scroll-wheel event.
enum NitroScrollEventTarget {
  /// The scroll view that received the event.
  case this
  /// The enclosing responder, usually an outer scroll view.
  case enclosing
}

/// What to do with a scroll-wheel event.
enum NitroScrollRoute {
  /// A mouse wheel event without phases, which the caller handles itself.
  case unrouted
  /// Held until the gesture's axis is picked.
  case held
  /// Deliver the event to the target.
  case current(NitroScrollEventTarget)
  /// Deliver these held events, which end with the current one, to the target.
  case released(NitroScrollEventTarget, [NSEvent])
}

/// Picks one scroll view per trackpad gesture, like AppKit does for nested scroll views.
///
/// AppKit's scroll views expect every event of a gesture (`mayBegin`, `began`, `changed`, `ended`) and
/// the momentum events after it. Deciding per event sends finger jitter and zero-delta events
/// (`mayBegin`, `ended`) to the outer scroll view, so the inner one never sees the gesture end and
/// drops its momentum. The router holds events until the fingers have moved a few points, picks the
/// predominant axis, and sends the whole gesture and its momentum to the scroll view that can
/// scroll along that axis in that direction.
struct NitroScrollGestureRouter {
  /// Finger travel needed before the axis is picked, so a slightly diagonal start doesn't pick the
  /// wrong axis.
  private static let axisLockDistance: CGFloat = 3

  private var target: NitroScrollEventTarget?
  private var pending: [NSEvent] = []
  private var pendingDistanceX: CGFloat = 0
  private var pendingDistanceY: CGFloat = 0
  private var pendingDeltaX: CGFloat = 0
  private var pendingDeltaY: CGFloat = 0

  /// `canScroll` reports whether the receiving scroll view scrolls along an axis, toward the top or
  /// leading edge when `towardStart` is set.
  mutating func route(
    _ event: NSEvent,
    canScroll: (_ vertical: Bool, _ towardStart: Bool) -> Bool
  ) -> NitroScrollRoute {
    let phase = event.phase
    if phase.isEmpty {
      let momentum = event.momentumPhase
      guard !momentum.isEmpty else { return .unrouted }
      let momentumTarget = target ?? Self.target(
        deltaX: event.scrollingDeltaX,
        deltaY: event.scrollingDeltaY,
        vertical: abs(event.scrollingDeltaY) >= abs(event.scrollingDeltaX),
        canScroll: canScroll
      )
      target = momentum.contains(.ended) || momentum.contains(.cancelled) ? nil : momentumTarget
      return .current(momentumTarget)
    }

    if phase.contains(.mayBegin) || phase.contains(.began) {
      target = nil
      // Keep a buffered `mayBegin` for the `began` that follows it.
      if phase.contains(.mayBegin) || pending.contains(where: { !$0.phase.contains(.mayBegin) }) {
        clearPending()
      }
    }
    if let target {
      return .current(target)
    }

    pending.append(event)
    pendingDistanceX += abs(event.scrollingDeltaX)
    pendingDistanceY += abs(event.scrollingDeltaY)
    pendingDeltaX += event.scrollingDeltaX
    pendingDeltaY += event.scrollingDeltaY
    let isEnding = phase.contains(.ended) || phase.contains(.cancelled)
    guard isEnding || max(pendingDistanceX, pendingDistanceY) >= Self.axisLockDistance else {
      return .held
    }
    let moved = pendingDistanceX > 0 || pendingDistanceY > 0
    let decided = moved
      ? Self.target(
        deltaX: pendingDeltaX,
        deltaY: pendingDeltaY,
        vertical: pendingDistanceY >= pendingDistanceX,
        canScroll: canScroll
      )
      : .this
    target = decided
    let events = pending
    clearPending()
    return .released(decided, events)
  }

  private mutating func clearPending() {
    pending.removeAll()
    pendingDistanceX = 0
    pendingDistanceY = 0
    pendingDeltaX = 0
    pendingDeltaY = 0
  }

  private static func target(
    deltaX: CGFloat,
    deltaY: CGFloat,
    vertical: Bool,
    canScroll: (_ vertical: Bool, _ towardStart: Bool) -> Bool
  ) -> NitroScrollEventTarget {
    canScroll(vertical, (vertical ? deltaY : deltaX) > 0) ? .this : .enclosing
  }
}
