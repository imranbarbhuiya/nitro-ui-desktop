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

    await runOffsetScrollContentChecks(window: window, contentView: contentView)
    _ = evalJS("globalThis.\(bridge).setMode('default'); 'ok'")
    await settle(window: window, contentView: contentView)
  }

  /// ScrollViewContent laid out 128 points down: the scroll range starts at zero, so the space above
  /// the content shows at rest and the end of the content scrolls fully into view.
  private func runOffsetScrollContentChecks(window: NSWindow, contentView: NSView) async {
    _ = evalJS("globalThis.__nitroScrollBridge.setMode('offset'); 'ok'")
    await settle(window: window, contentView: contentView)
    let scrollViews = allSubviews(in: contentView).compactMap { $0 as? NSScrollView }
    guard let scrollView = scrollViews.first(where: { abs(($0.documentView?.frame.minY ?? 0) - 128) < 0.5 }) else {
      let origins = scrollViews.map { $0.documentView?.frame.origin ?? .zero }
      record("scrollView.offsetContentReachable", passed: false, detail: "No ScrollView with content at y=128; documents at \(origins)")
      return
    }
    let clip = scrollView.contentView
    let document = scrollView.documentView?.frame ?? .zero
    let resting = clip.bounds.origin.y
    let lowest = clip.constrainBoundsRect(NSRect(origin: NSPoint(x: 0, y: -10_000), size: clip.bounds.size)).origin.y
    let highest = clip.constrainBoundsRect(NSRect(origin: NSPoint(x: 0, y: 100_000), size: clip.bounds.size)).origin.y
    let expectedHighest = document.maxY - clip.bounds.height
    record(
      "scrollView.offsetContentReachable",
      passed: abs(resting) < 0.5 && abs(lowest) < 0.5 && abs(highest - expectedHighest) < 0.5 && expectedHighest > 1000,
      detail: "document=\(document) visible=\(clip.bounds.size) resting=\(resting) range=\(lowest)...\(highest) expectedEnd=\(expectedHighest)"
    )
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
