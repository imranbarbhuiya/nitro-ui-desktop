import AppKit
import Foundation
@_spi(Testing) import NitroUIRenderer

/// `onScroll` on ScrollView and List, driven by programmatic scrolls, and the reachable area of
/// ScrollView content laid out with an offset.
extension SelfTestRunner {
  /// The content offsets the screen's `onScroll` recorded since the last call, or nil when the
  /// bridge is missing or returned something else.
  private func takeScrollEvents(from bridge: String) -> [CGPoint]? {
    guard let json = evalJS("globalThis.\(bridge).takeScrollEvents()"),
          let data = json.data(using: .utf8),
          let entries = try? JSONSerialization.jsonObject(with: data) as? [[String: Double]] else {
      return nil
    }
    return entries.compactMap { entry in
      guard let x = entry["x"], let y = entry["y"] else { return nil }
      return CGPoint(x: x, y: y)
    }
  }

  private func describe(_ events: [CGPoint]?) -> String {
    guard let events else { return "nil" }
    let shown = events.suffix(4).map { "(\(Int($0.x.rounded())),\(Int($0.y.rounded())))" }
    return "\(events.count)[..\(shown.joined(separator: ","))]"
  }

  private func isClose(_ point: CGPoint?, to expected: CGPoint) -> Bool {
    guard let point else { return false }
    return abs(point.x - expected.x) < 0.5 && abs(point.y - expected.y) < 0.5
  }

  private func settle(window: NSWindow, contentView: NSView) async {
    await sleepMs(60)
    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()
    await sleepMs(60)
    contentView.layoutSubtreeIfNeeded()
  }

  private func moveClip(of scrollView: NSScrollView, toY y: CGFloat) {
    let clip = scrollView.contentView
    let origin = clip.constrainBoundsRect(NSRect(origin: NSPoint(x: 0, y: y), size: clip.bounds.size)).origin
    clip.scroll(to: origin)
    scrollView.reflectScrolledClipView(clip)
  }

  // MARK: - ScrollView

  func runScrollViewScrollEventChecks(window: NSWindow, contentView: NSView) async {
    let bridge = "__nitroScrollBridge"
    _ = evalJS("globalThis.\(bridge).setMode('direct'); globalThis.\(bridge).setScrollEventsEnabled(true); 'ok'")
    await settle(window: window, contentView: contentView)
    guard let scrollView = allSubviews(in: contentView).compactMap({ $0 as? NSScrollView }).first else {
      record("scrollView.onScroll.programmatic", passed: false, detail: "Missing ScrollView")
      _ = evalJS("globalThis.\(bridge).setScrollEventsEnabled(false); globalThis.\(bridge).setMode('default'); 'ok'")
      return
    }
    moveClip(of: scrollView, toY: 0)
    _ = takeScrollEvents(from: bridge)

    // The callback runs while the clip view moves, so the events are there before the run loop turns.
    moveClip(of: scrollView, toY: 300)
    let down = takeScrollEvents(from: bridge)
    let downOrigin = scrollView.contentView.bounds.origin
    moveClip(of: scrollView, toY: 0)
    let up = takeScrollEvents(from: bridge)
    // A scroll to where the view already is moves nothing and reports nothing.
    moveClip(of: scrollView, toY: 0)
    let unmoved = takeScrollEvents(from: bridge)
    record(
      "scrollView.onScroll.programmatic",
      passed: abs(downOrigin.y - 300) < 0.5
        && isClose(down?.last, to: downOrigin)
        && (down ?? []).allSatisfy { $0.x == 0 && $0.y >= 0 && $0.y <= 300.5 }
        && isClose(up?.last, to: .zero)
        && unmoved?.isEmpty == true,
      detail: "origin=\(downOrigin) down=\(describe(down)) up=\(describe(up)) unmoved=\(describe(unmoved))"
    )

    // Removing the prop calls setOnScroll(undefined), after which scrolling reports nothing.
    _ = evalJS("globalThis.\(bridge).setScrollEventsEnabled(false); 'ok'")
    await settle(window: window, contentView: contentView)
    _ = takeScrollEvents(from: bridge)
    moveClip(of: scrollView, toY: 200)
    await sleepMs(30)
    let afterRemoval = takeScrollEvents(from: bridge)
    let movedAfterRemoval = scrollView.contentView.bounds.origin.y
    moveClip(of: scrollView, toY: 0)
    record(
      "scrollView.onScroll.removed",
      passed: afterRemoval?.isEmpty == true && abs(movedAfterRemoval - 200) < 0.5,
      detail: "moved to \(movedAfterRemoval), events=\(describe(afterRemoval))"
    )

    // Setting a callback again turns posting back on, whatever turned it off while there was none
    // (ScrollView's deferred-label cleanup restores the value it found).
    scrollView.contentView.postsBoundsChangedNotifications = false
    _ = evalJS("globalThis.\(bridge).setScrollEventsEnabled(true); 'ok'")
    await settle(window: window, contentView: contentView)
    _ = takeScrollEvents(from: bridge)
    moveClip(of: scrollView, toY: 150)
    let reattached = takeScrollEvents(from: bridge)
    let postingAfterReattach = scrollView.contentView.postsBoundsChangedNotifications
    _ = evalJS("globalThis.\(bridge).setScrollEventsEnabled(false); 'ok'")
    await settle(window: window, contentView: contentView)
    moveClip(of: scrollView, toY: 0)
    record(
      "scrollView.onScroll.reattachedAfterPostingOff",
      passed: postingAfterReattach && isClose(reattached?.last, to: CGPoint(x: 0, y: 150)),
      detail: "posting=\(postingAfterReattach) events=\(describe(reattached))"
    )

    await runOffsetScrollContentChecks(window: window, contentView: contentView)
    _ = evalJS("globalThis.\(bridge).setMode('default'); 'ok'")
    await settle(window: window, contentView: contentView)
  }

  /// ScrollViewContent laid out away from zero: the scroll range starts at zero and ends at the
  /// content's far edge, as on iOS. Content 128 points down rests with the space above it showing,
  /// content 40 points up is cut off at the top, and content 30 points right works the same horizontally.
  private func runOffsetScrollContentChecks(window: NSWindow, contentView: NSView) async {
    _ = evalJS("globalThis.__nitroScrollBridge.setMode('offset'); 'ok'")
    let cases: [(name: String, offsetCase: String, vertical: Bool, origin: CGFloat)] = [
      ("scrollView.offsetContentReachable", "top", true, 128),
      ("scrollView.offsetContentReachable.negative", "negative", true, -40),
      ("scrollView.offsetContentReachable.horizontal", "left", false, 30),
    ]
    for testCase in cases {
      _ = evalJS("globalThis.__nitroScrollBridge.setOffsetCase('\(testCase.offsetCase)'); 'ok'")
      await settle(window: window, contentView: contentView)
      let scrollViews = allSubviews(in: contentView).compactMap { $0 as? NSScrollView }
      guard let scrollView = scrollViews.first(where: { abs(($0.documentView?.frame.height ?? 0) - 1280) < 0.5 }) else {
        let frames = scrollViews.map { $0.documentView?.frame ?? .zero }
        record(testCase.name, passed: false, detail: "No ScrollView with 1280-point content; documents at \(frames)")
        continue
      }
      let clip = scrollView.contentView
      let document = scrollView.documentView?.frame ?? .zero
      let resting = clip.bounds.origin
      let lowest = clip.constrainBoundsRect(NSRect(origin: NSPoint(x: -10_000, y: -10_000), size: clip.bounds.size)).origin
      let highest = clip.constrainBoundsRect(NSRect(origin: NSPoint(x: 100_000, y: 100_000), size: clip.bounds.size)).origin
      let laidOut = testCase.vertical ? document.minY : document.minX
      let expectedEnd = testCase.vertical ? document.maxY - clip.bounds.height : document.maxX - clip.bounds.width
      let end = testCase.vertical ? highest.y : highest.x
      record(
        testCase.name,
        passed: abs(laidOut - testCase.origin) < 0.5
          && abs(resting.x) < 0.5 && abs(resting.y) < 0.5
          && abs(lowest.x) < 0.5 && abs(lowest.y) < 0.5
          && abs(end - expectedEnd) < 0.5 && expectedEnd > 300,
        detail: "document=\(document) visible=\(clip.bounds.size) resting=\(resting) range=\(lowest)...\(highest) expectedEnd=\(expectedEnd)"
      )
    }
  }

  // MARK: - List

  func runListScrollEventChecks(contentView: NSView) async {
    let bridge = "__nitroListBridge"
    _ = evalJS("globalThis.\(bridge).setScrollEventsEnabled(true); 'ok'")
    await sleepMs(120)
    contentView.layoutSubtreeIfNeeded()
    NitroListDiagnostics.scrollList(at: 0, in: contentView, to: .zero)
    _ = takeScrollEvents(from: bridge)

    NitroListDiagnostics.scrollList(at: 0, in: contentView, to: CGPoint(x: 0, y: 300))
    let down = takeScrollEvents(from: bridge)
    let downOffset = NitroListDiagnostics.inspect(in: contentView).first?.scrollOffset ?? .zero
    NitroListDiagnostics.scrollList(at: 0, in: contentView, to: .zero)
    let up = takeScrollEvents(from: bridge)
    record(
      "list.onScroll.programmatic",
      passed: abs(downOffset.y - 300) < 0.5
        && isClose(down?.last, to: downOffset)
        && (down ?? []).allSatisfy { $0.x == 0 && $0.y >= 0 && $0.y <= 300.5 }
        && isClose(up?.last, to: .zero),
      detail: "offset=\(downOffset) down=\(describe(down)) up=\(describe(up))"
    )

    // A jump to an anchored row reports where it lands.
    _ = evalJS("globalThis.\(bridge).setAnchor('card', 'r-30', 0); 'ok'")
    await sleepMs(150)
    contentView.layoutSubtreeIfNeeded()
    let anchored = takeScrollEvents(from: bridge)
    let anchoredOffset = NitroListDiagnostics.inspect(in: contentView).first?.scrollOffset ?? .zero
    _ = evalJS("globalThis.\(bridge).setAnchor(undefined, undefined); 'ok'")
    await sleepMs(60)
    record(
      "list.onScroll.anchorJump",
      passed: anchoredOffset.y > 300 && isClose(anchored?.last, to: anchoredOffset),
      detail: "offset=\(anchoredOffset) events=\(describe(anchored))"
    )

    _ = evalJS("globalThis.\(bridge).setScrollEventsEnabled(false); 'ok'")
    await sleepMs(120)
    _ = takeScrollEvents(from: bridge)
    NitroListDiagnostics.scrollList(at: 0, in: contentView, to: CGPoint(x: 0, y: 200))
    await sleepMs(30)
    let afterRemoval = takeScrollEvents(from: bridge)
    let movedAfterRemoval = NitroListDiagnostics.inspect(in: contentView).first?.scrollOffset.y ?? -1
    NitroListDiagnostics.scrollList(at: 0, in: contentView, to: .zero)
    record(
      "list.onScroll.removed",
      passed: afterRemoval?.isEmpty == true && abs(movedAfterRemoval - 200) < 0.5,
      detail: "moved to \(movedAfterRemoval), events=\(describe(afterRemoval))"
    )
  }
}
