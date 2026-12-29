import AppKit
import Foundation

/// An overlay scroller that takes the mouse whether or not it shows.
private final class ShownScroller: NSScroller {
  override class var isCompatibleWithOverlayScrollers: Bool { true }

  override func hitTest(_ point: NSPoint) -> NSView? {
    frame.contains(point) ? self : nil
  }
}

/// Which of two gestures recognize one click or drag. Fixtures live in `src/checks/gestureRelationsFixture.tsx`.
extension SelfTestRunner {
  func runGestureRelationChecks(window: NSWindow, contentView: NSView) async {
    guard evalJS("globalThis.__nitroMountGestureRelations(true); 'ok'") == "ok" else {
      record("gestureRelations.mount", passed: false, detail: "Could not mount the gesture relation fixtures")
      return
    }
    await sleepMs(400)
    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()

    await runSameViewTapChecks(window: window, contentView: contentView)
    await runDoubleClickAroundCheck(window: window, contentView: contentView)
    await runTapThenPressCheck(window: window, contentView: contentView)
    await runClickRunChecks(window: window, contentView: contentView)
    await runNestedGestureChecks(window: window, contentView: contentView)
    await runScrollPanChecks(window: window, contentView: contentView)

    _ = evalJS("globalThis.__nitroMountGestureRelations(false); 'ok'")
    await sleepMs(300)
  }

  private struct Snapshot: Decodable {
    var counts: [String: Int]
    var tapLocation: String

    subscript(_ name: String) -> Int { counts[name] ?? 0 }
  }

  private func snapshot() -> Snapshot {
    guard let raw = evalJS("globalThis.__nitroGestureRelations.snapshot()"),
          let decoded = try? JSONDecoder().decode(Snapshot.self, from: Data(raw.utf8)) else {
      return Snapshot(counts: [:], tapLocation: "<no snapshot>")
    }
    return decoded
  }

  /// The middle of the fixture's target with this label, in window coordinates.
  private func target(_ label: String, in contentView: NSView) -> NSPoint? {
    guard let text = findTextView(in: contentView, prefix: label), let view = text.superview else { return nil }
    return view.convert(NSPoint(x: view.bounds.midX, y: view.bounds.midY), to: nil)
  }

  private func send(_ type: NSEvent.EventType, at point: NSPoint, clickCount: Int = 1, in window: NSWindow) {
    guard let event = NSEvent.mouseEvent(
      with: type, location: point, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
      windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: clickCount,
      pressure: type == .leftMouseUp ? 0 : 1
    ) else { return }
    window.sendEvent(event)
  }

  /// `count` quick clicks at one spot, as the window server numbers them.
  private func click(at point: NSPoint, count: Int = 1, in window: NSWindow) async {
    for number in 1 ... count {
      send(.leftMouseDown, at: point, clickCount: number, in: window)
      send(.leftMouseUp, at: point, clickCount: number, in: window)
      await sleepMs(40)
    }
  }

  private func drag(from start: NSPoint, in window: NSWindow) async {
    send(.leftMouseDown, at: start, in: window)
    for step in 1 ... 6 {
      send(.leftMouseDragged, at: NSPoint(x: start.x + CGFloat(step * 6), y: start.y), in: window)
    }
    send(.leftMouseUp, at: NSPoint(x: start.x + 36, y: start.y), in: window)
    await sleepMs(80)
  }

  private func runSameViewTapChecks(window: NSWindow, contentView: NSView) async {
    let afterDoubleClickTime = UInt64(NSEvent.doubleClickInterval * 1000) + 200
    if let point = target("GR Both", in: contentView) {
      await click(at: point, count: 2, in: window)
      await sleepMs(afterDoubleClickTime)
      let result = snapshot()
      record(
        "gestureRelations.doubleClickFiresBoth",
        passed: result["single"] == 2 && result["double"] == 1,
        detail: "single=\(result["single"]) double=\(result["double"])"
      )
    } else {
      record("gestureRelations.doubleClickFiresBoth", passed: false, detail: "Missing fixture")
    }

    for (label, single, double) in [
      ("GR Waiting", "waitingSingle", "waitedForDouble"),
      ("GR Required", "requiredSingle", "requiredDouble"),
    ] {
      let name = "gestureRelations.\(single)WaitsForDoubleClick"
      guard let point = target(label, in: contentView) else {
        record(name, passed: false, detail: "Missing fixture")
        continue
      }
      await click(at: point, count: 2, in: window)
      await sleepMs(afterDoubleClickTime)
      let afterDouble = snapshot()
      await click(at: point, in: window)
      let rightAfterSingle = snapshot()
      let fired = await waitUntil { snapshot()[single] == 1 }
      let afterSingle = snapshot()
      record(
        name,
        passed: afterDouble[single] == 0 && afterDouble[double] == 1 && rightAfterSingle[single] == 0
          && fired && afterSingle[double] == 1,
        detail: "afterDoubleClick=\(afterDouble[single]),\(afterDouble[double]) "
          + "rightAfterClick=\(rightAfterSingle[single]) later=\(afterSingle[single]),\(afterSingle[double])"
      )
    }
  }

  /// A click on a view leaves the double click of the view around it possible, as in UIKit.
  private func runDoubleClickAroundCheck(window: NSWindow, contentView: NSView) async {
    let name = "gestureRelations.doubleClickOnTheViewAround"
    guard let point = target("GR Around", in: contentView) else {
      record(name, passed: false, detail: "Missing fixture")
      return
    }
    await click(at: point, count: 2, in: window)
    await sleepMs(150)
    let result = snapshot()
    record(
      name,
      passed: result["innerSingle"] == 2 && result["outerDouble"] == 1,
      detail: "innerSingle=\(result["innerSingle"]) outerDouble=\(result["outerDouble"])"
    )
  }

  /// A long press that needs a click first fails when only the click comes, and lets the tap that waits for it fire.
  private func runTapThenPressCheck(window: NSWindow, contentView: NSView) async {
    let name = "gestureRelations.tapWaitsForTapThenPress"
    guard let point = target("GR Press", in: contentView) else {
      record(name, passed: false, detail: "Missing fixture")
      return
    }
    await click(at: point, in: window)
    let rightAfterClick = snapshot()["pressWaitingTap"]
    let fired = await waitUntil { snapshot()["pressWaitingTap"] == 1 }
    record(name, passed: rightAfterClick == 0 && fired, detail: "rightAfterClick=\(rightAfterClick) later=\(snapshot()["pressWaitingTap"])")
  }

  /// In a run of quick clicks, a gesture that takes several of them recognizes once per group, not on every click
  /// after the first group, and a click held for too long for AppKit to count is none.
  private func runClickRunChecks(window: NSWindow, contentView: NSView) async {
    let tapName = "gestureRelations.doubleClickOncePerPair"
    if let point = target("GR Run Taps", in: contentView) {
      var fired: [Int] = []
      for number in 1 ... 5 {
        let before = snapshot()["runDouble"]
        send(.leftMouseDown, at: point, clickCount: number, in: window)
        send(.leftMouseUp, at: point, clickCount: number, in: window)
        await sleepMs(40)
        if snapshot()["runDouble"] > before { fired.append(number) }
      }
      let beforeHeld = snapshot()["runDouble"]
      send(.leftMouseDown, at: point, clickCount: 1, in: window)
      send(.leftMouseUp, at: point, clickCount: 0, in: window)
      await sleepMs(40)
      let heldFired = snapshot()["runDouble"] > beforeHeld
      record(tapName, passed: fired == [2, 4] && !heldFired, detail: "firedOnClicks=\(fired) heldFired=\(heldFired)")
    } else {
      record(tapName, passed: false, detail: "Missing fixture")
    }

    let pressName = "gestureRelations.pressAfterClickOncePerPair"
    if let point = target("GR Run Presses", in: contentView) {
      var fired: [Int] = []
      for number in 1 ... 4 {
        let before = snapshot()["runPress"]
        send(.leftMouseDown, at: point, clickCount: number, in: window)
        await sleepMs(200)
        send(.leftMouseUp, at: point, clickCount: number, in: window)
        await sleepMs(20)
        if snapshot()["runPress"] > before { fired.append(number) }
      }
      record(pressName, passed: fired == [2, 4], detail: "firedOnPresses=\(fired)")
    } else {
      record(pressName, passed: false, detail: "Missing fixture")
    }

    // The counts from JS are not checked before they get here, and adding one to the largest integer would trap.
    let endlessName = "gestureRelations.endlessTapsBeforePress"
    if let point = target("GR Endless Press", in: contentView) {
      await click(at: point, in: window)
      record(endlessName, passed: snapshot()["endlessPress"] == 0, detail: "presses=\(snapshot()["endlessPress"])")
    } else {
      record(endlessName, passed: false, detail: "Missing fixture")
    }
  }

  private func runNestedGestureChecks(window: NSWindow, contentView: NSView) async {
    for (label, inner, outer, together) in [
      ("GR Exclusive", "inner", "outer", false),
      ("GR Together", "togetherInner", "togetherOuter", true),
    ] {
      let name = "gestureRelations.\(together ? "nestedGesturesTogether" : "deepestGestureOnly")"
      guard let point = target(label, in: contentView) else {
        record(name, passed: false, detail: "Missing fixture")
        continue
      }
      await click(at: point, in: window)
      await sleepMs(150)
      await drag(from: point, in: window)
      let result = snapshot()
      let expectedOuter = together ? 1 : 0
      record(
        name,
        passed: result[inner + "Tap"] == 1 && result[outer + "Tap"] == expectedOuter
          && result[inner + "Pan"] == 1 && result[outer + "Pan"] == expectedOuter,
        detail: "taps=\(result[inner + "Tap"]),\(result[outer + "Tap"]) pans=\(result[inner + "Pan"]),\(result[outer + "Pan"])"
      )
    }

    // The click above was in the middle of the target.
    guard let view = findTextView(in: contentView, prefix: "GR Exclusive")?.superview else { return }
    let expected = "\(Int(view.bounds.midX.rounded())),\(Int(view.bounds.midY.rounded()))"
    let location = snapshot().tapLocation
    record("gestureRelations.location", passed: location == expected, detail: "location=\(location) expected=\(expected)")
  }

  /// `scrollView.panGestureRecognizer.isEnabled = false` stops scroll-wheel events and the scroller from scrolling.
  private func runScrollPanChecks(window: NSWindow, contentView: NSView) async {
    let name = "gestureRelations.disabledScrollPanStopsScrolling"
    guard let scrollView = findTextView(in: contentView, prefix: "GR Scroll")?.enclosingScrollView,
          let wheel = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: -40, wheel2: 0, wheel3: 0),
          let event = NSEvent(cgEvent: wheel) else {
      record(name, passed: false, detail: "Missing fixture")
      return
    }
    _ = evalJS("globalThis.__nitroGestureRelations.setScrolling(false); 'ok'")
    scrollView.scrollWheel(with: event)
    await sleepMs(150)
    let whileDisabled = scrollView.contentView.bounds.minY
    // AppKit's overlay scroller takes the mouse only while it shows.
    let scroller = scrollView.verticalScroller
    scrollView.verticalScroller = ShownScroller()
    scrollView.tile()
    let scrollerPoint = scrollView.verticalScroller.flatMap { scroller in
      scrollView.superview?.convert(NSPoint(x: scroller.bounds.midX, y: scroller.bounds.midY), from: scroller)
    }
    let hitWhileDisabled = scrollerPoint.flatMap { scrollView.hitTest($0) }
    _ = evalJS("globalThis.__nitroGestureRelations.setScrolling(true); 'ok'")
    let hitWhileEnabled = scrollerPoint.flatMap { scrollView.hitTest($0) }
    scrollView.verticalScroller = scroller
    scrollView.tile()
    record(
      "gestureRelations.disabledScrollPanStopsTheScroller",
      passed: !(hitWhileDisabled is NSScroller) && hitWhileEnabled is NSScroller,
      detail: "hitWhileDisabled=\(hitWhileDisabled.map { "\(type(of: $0))" } ?? "nil") "
        + "enabled=\(hitWhileEnabled.map { "\(type(of: $0))" } ?? "nil")"
    )
    scrollView.scrollWheel(with: event)
    let scrolled = await waitUntil { scrollView.contentView.bounds.minY > 0 }
    let sleepState = DisplaySleepState.current()
    let detail = "whileDisabled=\(whileDisabled) enabled=\(scrollView.contentView.bounds.minY)"
    if whileDisabled == 0, !scrolled, sleepState.isDisplayAsleepOrLocked {
      recordSkipped(name, detail: "\(sleepState.description); \(detail)")
    } else {
      record(name, passed: whileDisabled == 0 && scrolled, detail: detail)
    }
  }
}
