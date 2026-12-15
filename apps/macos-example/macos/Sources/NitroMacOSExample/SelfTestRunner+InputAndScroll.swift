import AppKit
import CoreGraphics
import Foundation

/// Mouse focus for text inputs and trackpad scrolling in nested scroll views, driven with
/// synthesized events sent through `NSWindow.sendEvent` like real hardware input.
extension SelfTestRunner {
  // MARK: - TextInput click focus

  /// Runs before anything else on the Inputs tab, so no input has been focused or filled yet.
  func runTextInputClickFocusChecks(window: NSWindow, contentView: NSView) async {
    let editors = allSubviews(in: contentView).compactMap { $0 as? NSTextView }
    guard editors.count >= 3 else {
      record("textInput.clickFocus.found", passed: false, detail: "Expected 3 NSTextViews, found \(editors.count)")
      return
    }
    for (name, editor) in [("single1", editors[0]), ("single2", editors[1]), ("multiline", editors[2])] {
      guard let host = editor.enclosingScrollView?.superview else {
        record("textInput.clickFocus.\(name)", passed: false, detail: "Missing input host view")
        continue
      }
      _ = window.makeFirstResponder(nil)
      let windowPoint = host.convert(NSPoint(x: host.bounds.midX, y: host.bounds.midY), to: nil)
      let hitView = contentView.superview?.hitTest(windowPoint) ?? contentView.hitTest(windowPoint)
      sendTrackedClick(in: window, at: windowPoint)
      let focused = await waitUntil { window.firstResponder === editor }
      // An editor that does not track the mouse, as in a window that is not key, leaves the mouse-up queued, and a
      // click sent while one is pending does not move focus. So wait until the app has taken it off the queue.
      _ = await waitUntil {
        NSApp.nextEvent(matching: .leftMouseUp, until: nil, inMode: .default, dequeue: false) == nil
      }
      record(
        "textInput.clickFocus.\(name)",
        passed: focused,
        detail: "hit=\(hitView.map { String(describing: type(of: $0)) } ?? "nil") firstResponder=\(window.firstResponder.map { String(describing: type(of: $0)) } ?? "nil") text='\(editor.string)'"
      )
    }
    _ = window.makeFirstResponder(nil)
  }

  /// Queues the mouse-up before sending the mouse-down, like hardware input, so a view that tracks
  /// the mouse inside `mouseDown` (such as `NSTextView`) gets its mouse-up and returns.
  private func sendTrackedClick(in window: NSWindow, at windowPoint: NSPoint) {
    let timestamp = ProcessInfo.processInfo.systemUptime
    guard let down = NSEvent.mouseEvent(
      with: .leftMouseDown,
      location: windowPoint,
      modifierFlags: [],
      timestamp: timestamp,
      windowNumber: window.windowNumber,
      context: nil,
      eventNumber: 0,
      clickCount: 1,
      pressure: 1
    ), let up = NSEvent.mouseEvent(
      with: .leftMouseUp,
      location: windowPoint,
      modifierFlags: [],
      timestamp: timestamp + 0.05,
      windowNumber: window.windowNumber,
      context: nil,
      eventNumber: 0,
      clickCount: 1,
      pressure: 0
    ) else {
      record("textInput.clickFocus.makeEvent", passed: false, detail: "Failed to create mouse events")
      return
    }
    NSApp.postEvent(up, atStart: false)
    window.sendEvent(down)
  }

  // MARK: - Trackpad scrolling in nested scroll views

  /// A horizontal swipe over the inner ScrollView scrolls it with momentum, and a vertical swipe
  /// over it scrolls the outer one.
  func runTrackpadNestedScrollViewChecks(window: NSWindow, contentView: NSView) async {
    let scrollViews = allSubviews(in: contentView).compactMap { $0 as? NSScrollView }
    guard scrollViews.count >= 2 else {
      record("scroll.trackpad.found", passed: false, detail: "Expected >=2 NSScrollViews, found \(scrollViews.count)")
      return
    }
    await runTrackpadNestedChecks(prefix: "scroll", window: window, outer: scrollViews[0], inner: scrollViews[1])
  }

  /// Same as `runTrackpadNestedScrollViewChecks` for the horizontal List nested in a vertical ScrollView.
  func runTrackpadNestedListChecks(window: NSWindow, contentView: NSView) async {
    let scrollViews = allSubviews(in: contentView).compactMap { $0 as? NSScrollView }
    guard scrollViews.count >= 3 else {
      record("list.trackpad.found", passed: false, detail: "Expected >=3 NSScrollViews, found \(scrollViews.count)")
      return
    }
    await runTrackpadNestedChecks(prefix: "list", window: window, outer: scrollViews[1], inner: scrollViews[2])
  }

  private func runTrackpadNestedChecks(
    prefix: String,
    window: NSWindow,
    outer: NSScrollView,
    inner: NSScrollView
  ) async {
    scrollClip(of: outer, to: .zero)
    scrollClip(of: inner, to: .zero)
    inner.superview?.scrollToVisible(inner.frame)
    await sleepMs(120)

    let point = inner.convert(NSPoint(x: inner.bounds.midX, y: inner.bounds.midY), to: nil)
    let innerX0 = inner.contentView.bounds.origin.x
    let outerY0 = outer.contentView.bounds.origin.y
    let maxInnerX = (inner.documentView?.frame.width ?? 0) - inner.contentView.bounds.width

    // Horizontal swipe with one frame of vertical finger jitter, then a momentum fling.
    var steps: [CGSize] = [CGSize(width: -4, height: 0)]
    for index in 0 ..< 10 {
      steps.append(index == 5 ? CGSize(width: 0, height: 1) : CGSize(width: -10, height: 0))
    }
    await sendTrackpadPhase(in: window, at: point, deltas: [.zero], phase: .mayBegin)
    await sendTrackpadPhase(in: window, at: point, deltas: [steps[0]], phase: .began)
    await sendTrackpadPhase(in: window, at: point, deltas: Array(steps.dropFirst()), phase: .changed)
    // AppKit applies a gesture's deltas when the display next refreshes (never, while it is asleep), so wait for
    // the view to catch up with the fingers. They stay down meanwhile, so nothing else moves it.
    let draggedDistance = steps.reduce(0) { $0 - $1.width }
    _ = await waitUntil { inner.contentView.bounds.origin.x - innerX0 >= draggedDistance - 2 }
    let innerXDrag = inner.contentView.bounds.origin.x
    let outerYDrag = outer.contentView.bounds.origin.y
    await sendTrackpadPhase(in: window, at: point, deltas: [.zero], phase: .ended)
    let innerXEnded = inner.contentView.bounds.origin.x
    await sendTrackpadPhase(in: window, at: point, deltas: [CGSize(width: -8, height: 0)], momentum: .began)
    await sendTrackpadPhase(
      in: window,
      at: point,
      deltas: Array(repeating: CGSize(width: -6, height: 0), count: 6),
      momentum: .changed
    )
    await sendTrackpadPhase(in: window, at: point, deltas: [.zero], momentum: .ended)
    let innerXMomentumSent = inner.contentView.bounds.origin.x
    // How far AppKit carries momentum depends on frame timing, so wait for the views to settle
    // instead of sampling once, and track that the inner view never moves backwards meanwhile.
    var lowestInnerX = min(innerXEnded, innerXMomentumSent)
    var settledSamples = 0
    var lastInnerX = innerXMomentumSent
    let deadline = ProcessInfo.processInfo.systemUptime + 3
    while settledSamples < 4 && ProcessInfo.processInfo.systemUptime < deadline {
      await sleepMs(50)
      let current = inner.contentView.bounds.origin.x
      lowestInnerX = min(lowestInnerX, current)
      settledSamples = abs(current - lastInnerX) < 0.25 ? settledSamples + 1 : 0
      lastInnerX = current
    }
    let innerXMomentum = inner.contentView.bounds.origin.x
    let outerYMomentum = outer.contentView.bounds.origin.y

    let tracksFingers = abs((innerXDrag - innerX0) - draggedDistance) <= 2
    // Momentum keeps the inner view moving the same way after the fingers lift. Without gesture
    // routing it lost the gesture's end and its momentum, and stopped dead at `ended`.
    let momentumGain = innerXMomentum - innerXEnded
    let momentumCarries = (momentumGain > 0.5 || innerXEnded >= maxInnerX - 0.5) && lowestInnerX >= innerXEnded - 0.5
    let outerStill = abs(outerYDrag - outerY0) <= 0.5 && abs(outerYMomentum - outerY0) <= 0.5
    recordUnlessDisplayAsleep(
      "\(prefix).trackpad.horizontalSwipeScrollsInner",
      passed: tracksFingers && momentumCarries && outerStill,
      detail: "innerX \(innerX0)->drag \(innerXDrag) (expected +\(draggedDistance))->ended \(innerXEnded)->momentum sent \(innerXMomentumSent)->settled \(innerXMomentum) (gain \(momentumGain), lowest \(lowestInnerX), settled=\(settledSamples >= 4)) max=\(maxInnerX); outerY \(outerY0)->\(outerYDrag)->\(outerYMomentum)"
    )

    // Vertical swipe over the inner view goes to the outer view.
    let innerX1 = inner.contentView.bounds.origin.x
    let outerY1 = outer.contentView.bounds.origin.y
    let verticalSteps = [CGSize(width: 0, height: -4)] + Array(repeating: CGSize(width: 0, height: -10), count: 8)
    let verticalDistance = verticalSteps.reduce(0) { $0 - $1.height }
    // The outer view follows the fingers until it reaches its end.
    let outerBottom = (outer.documentView?.frame.height ?? 0) - outer.contentView.bounds.height
    let outerRoom = restingOrigin(of: outer, near: NSPoint(x: 0, y: outerBottom)).y - outerY1
    let expectedOuterMove = min(verticalDistance, outerRoom)
    await sendTrackpadPhase(in: window, at: point, deltas: [.zero], phase: .mayBegin)
    await sendTrackpadPhase(in: window, at: point, deltas: [verticalSteps[0]], phase: .began)
    var outerTrace = [outer.contentView.bounds.origin.y]
    for step in verticalSteps.dropFirst() {
      await sendTrackpadPhase(in: window, at: point, deltas: [step], phase: .changed)
      outerTrace.append(outer.contentView.bounds.origin.y)
    }
    // As above: the last deltas land when the display next refreshes.
    _ = await waitUntil { outer.contentView.bounds.origin.y - outerY1 >= expectedOuterMove - 2 }
    let outerYDragV = outer.contentView.bounds.origin.y
    await sendTrackpadPhase(in: window, at: point, deltas: [.zero], phase: .ended)
    // The inner view must stay where it was, so give it time to move.
    await sleepMs(400)
    let innerX2 = inner.contentView.bounds.origin.x
    let outerMove = outerYDragV - outerY1
    recordUnlessDisplayAsleep(
      "\(prefix).trackpad.verticalSwipeScrollsOuter",
      passed: outerMove >= expectedOuterMove - 2 && outerMove <= verticalDistance + 2 && abs(innerX2 - innerX1) <= 1,
      detail: "outerY \(outerY1)->drag \(outerYDragV) (expected +\(expectedOuterMove), room \(outerRoom)) trace=\(outerTrace); innerX \(innerX1)->\(innerX2)"
    )

    scrollClip(of: inner, to: .zero)
    scrollClip(of: outer, to: .zero)
  }

  func recordUnlessDisplayAsleep(_ name: String, passed: Bool, detail: String) {
    let sleepState = DisplaySleepState.current()
    if !passed && sleepState.isDisplayAsleepOrLocked {
      recordSkipped(name, detail: "\(sleepState.description); \(detail)")
    } else {
      record(name, passed: passed, detail: detail)
    }
  }

  /// The scroll origin closest to `point` that doesn't rubber-band.
  private func restingOrigin(of scrollView: NSScrollView, near point: NSPoint) -> NSPoint {
    let clip = scrollView.contentView
    return clip.constrainBoundsRect(NSRect(origin: point, size: clip.bounds.size)).origin
  }

  private func scrollClip(of scrollView: NSScrollView, to point: NSPoint) {
    scrollView.contentView.scroll(to: restingOrigin(of: scrollView, near: point))
    scrollView.reflectScrolledClipView(scrollView.contentView)
  }

  /// Sends one trackpad scroll event per delta, a display frame apart. Pass `phase` for finger
  /// events and `momentum` for the fling that follows them.
  func sendTrackpadPhase(
    in window: NSWindow,
    at windowPoint: NSPoint,
    deltas: [CGSize],
    phase: NSEvent.Phase = [],
    momentum: NSEvent.Phase = []
  ) async {
    for delta in deltas {
      guard let event = makeTrackpadScrollEvent(
        in: window,
        at: windowPoint,
        delta: delta,
        phase: phase,
        momentum: momentum
      ) else {
        record("trackpad.makeEvent", passed: false, detail: "Failed to create a trackpad scroll event")
        return
      }
      window.sendEvent(event)
      await sleepMs(8)
    }
  }

  private func makeTrackpadScrollEvent(
    in window: NSWindow,
    at windowPoint: NSPoint,
    delta: CGSize,
    phase: NSEvent.Phase,
    momentum: NSEvent.Phase
  ) -> NSEvent? {
    // A CGEvent copied from a window mouse event keeps that window, so the converted NSEvent
    // has the right window and locationInWindow for hit testing.
    guard let base = NSEvent.mouseEvent(
      with: .mouseMoved,
      location: windowPoint,
      modifierFlags: [],
      timestamp: ProcessInfo.processInfo.systemUptime,
      windowNumber: window.windowNumber,
      context: nil,
      eventNumber: 0,
      clickCount: 0,
      pressure: 0
    ), let cgEvent = base.cgEvent?.copy() else {
      return nil
    }
    cgEvent.type = .scrollWheel
    cgEvent.setIntegerValueField(.scrollWheelEventIsContinuous, value: 1)
    cgEvent.setIntegerValueField(.scrollWheelEventPointDeltaAxis1, value: Int64(delta.height))
    cgEvent.setIntegerValueField(.scrollWheelEventPointDeltaAxis2, value: Int64(delta.width))
    cgEvent.setDoubleValueField(.scrollWheelEventFixedPtDeltaAxis1, value: Double(delta.height))
    cgEvent.setDoubleValueField(.scrollWheelEventFixedPtDeltaAxis2, value: Double(delta.width))
    cgEvent.setIntegerValueField(.scrollWheelEventScrollPhase, value: Self.cgScrollPhase(phase))
    cgEvent.setIntegerValueField(.scrollWheelEventMomentumPhase, value: Self.cgMomentumPhase(momentum))
    return NSEvent(cgEvent: cgEvent)
  }

  private static func cgScrollPhase(_ phase: NSEvent.Phase) -> Int64 {
    switch phase {
    case .mayBegin: Int64(CGScrollPhase.mayBegin.rawValue)
    case .began: Int64(CGScrollPhase.began.rawValue)
    case .changed: Int64(CGScrollPhase.changed.rawValue)
    case .ended: Int64(CGScrollPhase.ended.rawValue)
    case .cancelled: Int64(CGScrollPhase.cancelled.rawValue)
    default: 0
    }
  }

  private static func cgMomentumPhase(_ phase: NSEvent.Phase) -> Int64 {
    switch phase {
    case .began: Int64(CGMomentumScrollPhase.begin.rawValue)
    case .changed: Int64(CGMomentumScrollPhase.continuous.rawValue)
    case .ended: Int64(CGMomentumScrollPhase.end.rawValue)
    default: 0
    }
  }
}
