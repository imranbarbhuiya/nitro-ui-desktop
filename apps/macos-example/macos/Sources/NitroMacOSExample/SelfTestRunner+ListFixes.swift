import AppKit
import Foundation
@_spi(Testing) import NitroUIRenderer

/// List cell bookkeeping across snapshot applies, viewport filling, and scroll edge cases on the
/// List tab.
extension SelfTestRunner {
  func runListFixChecks(window: NSWindow, contentView: NSView) async {
    guard await clickTab("Tab:List", in: window, contentView: contentView) else { return }
    await resetListFixture(contentView: contentView)

    await runListCellAccountingChecks(contentView: contentView)
    await runListShortRowFillChecks(contentView: contentView)
    await runListAccessibilityRowChecks(contentView: contentView)
    runOverlayScrollerChecks(contentView: contentView)
    await runRefreshableListFitsChecks(window: window, contentView: contentView)
    await runTrackpadRestKeepsAnchorChecks(window: window, contentView: contentView)
    await resetListFixture(contentView: contentView)
    await runListScrollEventChecks(contentView: contentView)

    await resetListFixture(contentView: contentView)
    // Last: its thin rows leave hundreds of cells in the list's pools.
    await runListCollapsedRowChecks(window: window, contentView: contentView)
    await resetListFixture(contentView: contentView)
  }

  func listMetrics(in contentView: NSView) -> NitroListMetrics? {
    contentView.layoutSubtreeIfNeeded()
    return NitroListDiagnostics.inspect(in: contentView).first
  }

  /// The first list's bound rows, through the list's accessibility rows.
  func listRowViews(in contentView: NSView) -> [NSView] {
    let list = allSubviews(in: contentView).first { $0.accessibilityRole() == .list }
    return (list?.accessibilityRows() ?? []).compactMap { $0 as? NSView }
  }

  func resetListFixture(contentView: NSView) async {
    _ = evalJS("globalThis.__nitroListBridge.setAnchor(undefined, undefined); 'ok'")
    _ = evalJS("globalThis.__nitroListBridge.setEstimatedItemSize(56); 'ok'")
    _ = evalJS("globalThis.__nitroListBridge.loadBulk(60); 'ok'")
    await sleepMs(120)
    NitroListDiagnostics.scrollList(at: 0, in: contentView, to: .zero)
    await sleepMs(60)
  }

  /// Every cell view in the document view is active, pooled, or fading out; anything else leaked.
  func cellAccounting(_ metrics: NitroListMetrics?) -> (balanced: Bool, detail: String) {
    guard let metrics else { return (false, "no list") }
    let tracked = metrics.activeCellCount + metrics.pooledCellCount + metrics.outgoingCellCount
    return (
      metrics.mountedCellViewCount == tracked,
      "mounted=\(metrics.mountedCellViewCount) active=\(metrics.activeCellCount) pooled=\(metrics.pooledCellCount) outgoing=\(metrics.outgoingCellCount) blank=\(metrics.blankVisibleRowCount) offsetY=\(metrics.scrollOffset.y) max=\(metrics.maxScrollOffset.y)"
    )
  }

  // MARK: - Snapshot apply keeps every cell tracked

  private func runListCellAccountingChecks(contentView: NSView) async {
    let reduceMotion = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    // Animated inserts above the anchor move its offset while the snapshot applies: in the middle,
    // stuck to the bottom like a chat (the offset clamps to the end), and with no anchor at the
    // top, where the inserted row is in view.
    for (key, alignment) in [("r-30", 0.5), ("r-59", 1.0), (nil, 0.0)] as [(String?, Double)] {
      let name = key ?? "unanchored"
      if let key {
        _ = evalJS("globalThis.__nitroListBridge.setAnchor('card', '\(key)', \(alignment)); 'ok'")
      }
      await sleepMs(150)
      var details: [String] = []
      var balanced = true
      var fadesOnlyInserted = true
      var fadingRows = 0
      for _ in 0 ..< 3 {
        _ = evalJS("globalThis.__nitroListBridge.insertFirst(); 'ok'")
        // During the first half of the 0.2 s fade, only rows new in this snapshot are mostly transparent.
        // Sample repeatedly, since a slow machine may start the fade a few frames late.
        var fadingThisInsert = Set<ObjectIdentifier>()
        let sampleEnd = CACurrentMediaTime() + 0.15
        while CACurrentMediaTime() < sampleEnd {
          for row in listRowViews(in: contentView) where (row.layer?.presentation()?.opacity ?? 1) < 0.5 {
            guard fadingThisInsert.insert(ObjectIdentifier(row)).inserted else { continue }
            fadesOnlyInserted = fadesOnlyInserted && findText(in: row, prefix: "Inserted") != nil
          }
          await sleepMs(8)
        }
        fadingRows += fadingThisInsert.count
        // Animated applies recycle fading-out rows 0.2 s later.
        await sleepMs(200)
        let accounting = cellAccounting(listMetrics(in: contentView))
        balanced = balanced && accounting.balanced
        details.append(accounting.detail)
      }
      let blank = listMetrics(in: contentView)?.blankVisibleRowCount ?? -1
      record(
        "listFix.anchoredInsertKeepsCellsTracked.\(name)",
        // With Reduce Motion the list applies snapshots without fading, so no row may be transparent.
        passed: balanced && blank == 0 && fadesOnlyInserted
          && (reduceMotion ? fadingRows == 0 : key != nil || fadingRows > 0),
        detail: "reduceMotion=\(reduceMotion) fadingRows=\(fadingRows) onlyInserted=\(fadesOnlyInserted) "
          + details.joined(separator: " | ")
      )
      _ = evalJS("globalThis.__nitroListBridge.setAnchor(undefined, undefined); 'ok'")
      _ = evalJS("globalThis.__nitroListBridge.loadBulk(60); 'ok'")
      await sleepMs(120)
      NitroListDiagnostics.scrollList(at: 0, in: contentView, to: .zero)
      await sleepMs(60)
    }

    // Removing rows while scrolled to the end clamps the offset during the apply.
    var details: [String] = []
    var balanced = true
    for (count, animatedRemove) in [(60, true), (60, false)] {
      _ = evalJS("globalThis.__nitroListBridge.loadBulk(\(count)); 'ok'")
      await sleepMs(120)
      let maxY = listMetrics(in: contentView)?.maxScrollOffset.y ?? 0
      NitroListDiagnostics.scrollList(at: 0, in: contentView, to: CGPoint(x: 0, y: maxY))
      await sleepMs(60)
      if animatedRemove {
        _ = evalJS("globalThis.__nitroListBridge.removeFirst(); 'ok'")
        _ = evalJS("globalThis.__nitroListBridge.removeFirst(); 'ok'")
      } else {
        _ = evalJS("globalThis.__nitroListBridge.loadBulk(20); 'ok'")
      }
      await sleepMs(350)
      let accounting = cellAccounting(listMetrics(in: contentView))
      balanced = balanced && accounting.balanced && (listMetrics(in: contentView)?.blankVisibleRowCount ?? 1) == 0
      details.append("\(animatedRemove ? "remove2" : "replace20"): \(accounting.detail)")
    }
    record(
      "listFix.removalPastNewMaxKeepsCellsTracked",
      passed: balanced,
      detail: details.joined(separator: " | ")
    )
  }

  // MARK: - Rows shorter than the estimate still fill the viewport

  private func runListShortRowFillChecks(contentView: NSView) async {
    // Fresh rows the list has never measured, estimated at four times their real height.
    _ = evalJS("globalThis.__nitroListBridge.loadBulk(400); 'ok'")
    _ = evalJS("globalThis.__nitroListBridge.setEstimatedItemSize(240); 'ok'")
    await sleepMs(150)
    var details: [String] = []
    var passed = true
    for target in [24_000.0, 60_000.0] {
      let maxY = listMetrics(in: contentView)?.maxScrollOffset.y ?? 0
      NitroListDiagnostics.scrollList(at: 0, in: contentView, to: CGPoint(x: 0, y: min(target, maxY)))
      await sleepMs(40)
      let metrics = listMetrics(in: contentView)
      let blank = metrics?.blankVisibleRowCount ?? -1
      passed = passed && blank == 0 && cellAccounting(metrics).balanced
      details.append("target=\(target) blank=\(blank) visible=\(String(describing: metrics?.visibleRange)) \(cellAccounting(metrics).detail)")
    }
    record("listFix.shortRowsFillViewport", passed: passed, detail: details.joined(separator: " | "))
    _ = evalJS("globalThis.__nitroListBridge.setEstimatedItemSize(56); 'ok'")
    _ = evalJS("globalThis.__nitroListBridge.loadBulk(60); 'ok'")
    await sleepMs(120)
  }

  // MARK: - Accessibility rows

  private func runListAccessibilityRowChecks(contentView: NSView) async {
    guard let list = allSubviews(in: contentView).first(where: { $0.accessibilityRole() == .list }) else {
      record("listFix.accessibilityRows", passed: false, detail: "No view with the list role")
      return
    }
    NitroListDiagnostics.scrollList(at: 0, in: contentView, to: CGPoint(x: 0, y: 900))
    await sleepMs(60)
    let rows = (list.accessibilityRows() ?? []).compactMap { $0 as? NSView }
    let indices = rows.map { $0.accessibilityIndex() }
    let consecutive = zip(indices, indices.dropFirst()).allSatisfy { $1 == $0 + 1 }
    let visible = listMetrics(in: contentView)?.visibleRange
    let coversVisible = visible.map { range in
      indices.first.map { $0 <= range.lowerBound } == true && indices.last.map { $0 >= range.upperBound } == true
    } ?? false
    let rowCount = list.accessibilityRowCount()
    record(
      "listFix.accessibilityRows",
      passed: rowCount == 60 && !indices.isEmpty && consecutive && coversVisible && (indices.first ?? 0) > 0,
      detail: "rowCount=\(rowCount) indices=\(indices) visible=\(String(describing: visible))"
    )
    NitroListDiagnostics.scrollList(at: 0, in: contentView, to: .zero)
    await sleepMs(40)
  }

  // MARK: - Overlay scrollers

  /// AppKit sets every scroll view to the user's preferred scroller style when the preference
  /// changes, through the `scrollerStyle` setter. Content is laid out for the full width, so the
  /// list and scroll views keep overlay scrollers that don't shrink the clip view.
  private func runOverlayScrollerChecks(contentView: NSView) {
    let scrollViews = allSubviews(in: contentView).compactMap { $0 as? NSScrollView }
      .filter { !($0.documentView is NSTextView) }
    var details: [String] = []
    var passed = scrollViews.count >= 3
    for scrollView in scrollViews {
      scrollView.scrollerStyle = .legacy
      scrollView.tile()
      let style = scrollView.scrollerStyle
      let clipWidth = scrollView.contentView.frame.width
      passed = passed && style == .overlay && abs(clipWidth - scrollView.bounds.width) < 0.5
      details.append("\(type(of: scrollView)) style=\(style.rawValue) clip=\(clipWidth) bounds=\(scrollView.bounds.width)")
      scrollView.scrollerStyle = .overlay
    }
    record("listFix.overlayScrollersKept", passed: passed, detail: details.joined(separator: " | "))
  }

  // MARK: - Refreshable list that fits its viewport

  /// A swipe up over a refreshable list whose rows fit belongs to the enclosing view, while a pull
  /// down from the top still refreshes it.
  private func runRefreshableListFitsChecks(window: NSWindow, contentView: NSView) async {
    _ = evalJS("globalThis.__nitroListBridge.loadBulk(2); 'ok'")
    _ = evalJS("globalThis.__nitroListBridge.resetRefreshCount(); 'ok'")
    await sleepMs(120)
    guard let list = allSubviews(in: contentView).compactMap({ $0 as? NSScrollView }).first else {
      record("listFix.refreshableFits.found", passed: false, detail: "No list scroll view")
      return
    }
    let point = list.convert(NSPoint(x: list.bounds.midX, y: list.bounds.midY), to: nil)
    let fits = (listMetrics(in: contentView)?.maxScrollOffset.y ?? 1) == 0

    var swipeTrace: [CGFloat] = []
    await sendTrackpadPhase(in: window, at: point, deltas: [.zero], phase: .mayBegin)
    for (index, step) in ([-4] + Array(repeating: -12, count: 8) as [CGFloat]).enumerated() {
      await sendTrackpadPhase(in: window, at: point, deltas: [CGSize(width: 0, height: step)], phase: index == 0 ? .began : .changed)
      swipeTrace.append(list.contentView.bounds.origin.y)
    }
    await sendTrackpadPhase(in: window, at: point, deltas: [.zero], phase: .ended)
    await sleepMs(400)
    let swipeIgnored = swipeTrace.allSatisfy { abs($0) <= 0.5 }

    var pullTrace: [CGFloat] = []
    await sendTrackpadPhase(in: window, at: point, deltas: [.zero], phase: .mayBegin)
    for (index, step) in ([4] + Array(repeating: 24, count: 8) as [CGFloat]).enumerated() {
      await sendTrackpadPhase(in: window, at: point, deltas: [CGSize(width: 0, height: step)], phase: index == 0 ? .began : .changed)
      pullTrace.append(list.contentView.bounds.origin.y)
    }
    await sendTrackpadPhase(in: window, at: point, deltas: [.zero], phase: .ended)
    await sleepMs(500)
    let refreshCount = Int(evalJS("String(globalThis.__nitroListBridge.getRefreshCount())") ?? "0") ?? 0

    recordUnlessDisplayAsleep(
      "listFix.refreshableFitsYieldsSwipe",
      passed: fits && swipeIgnored && refreshCount == 1,
      detail: "fits=\(fits) swipeTrace=\(swipeTrace) pullTrace=\(pullTrace) refreshCount=\(refreshCount)"
    )
    _ = evalJS("globalThis.__nitroListBridge.setRefreshing(false); 'ok'")
    _ = evalJS("globalThis.__nitroListBridge.loadBulk(60); 'ok'")
    await sleepMs(120)
  }

  // MARK: - Resting fingers keep the anchor

  private func runTrackpadRestKeepsAnchorChecks(window: NSWindow, contentView: NSView) async {
    guard let list = allSubviews(in: contentView).compactMap({ $0 as? NSScrollView }).first else {
      record("listFix.trackpadRest.found", passed: false, detail: "No list scroll view")
      return
    }
    let point = list.convert(NSPoint(x: list.bounds.midX, y: list.bounds.midY), to: nil)

    /// Anchors row 30, runs `gesture` over the list, then inserts a row above it. Returns how far
    /// the offset moved: by the inserted row while anchored, not at all once the anchor is gone.
    func offsetChangeAfterInsert(_ gesture: () async -> Void) async -> (before: CGFloat, after: CGFloat) {
      _ = evalJS("globalThis.__nitroListBridge.setAnchor(undefined, undefined); 'ok'")
      _ = evalJS("globalThis.__nitroListBridge.loadBulk(60); 'ok'")
      await sleepMs(80)
      _ = evalJS("globalThis.__nitroListBridge.setAnchor('card', 'r-30', 0.5); 'ok'")
      await sleepMs(150)
      await gesture()
      await sleepMs(300)
      let before = listMetrics(in: contentView)?.scrollOffset.y ?? 0
      _ = evalJS("globalThis.__nitroListBridge.insertFirst(); 'ok'")
      await sleepMs(350)
      return (before, listMetrics(in: contentView)?.scrollOffset.y ?? 0)
    }

    // Two fingers rest on the trackpad and lift without moving.
    let rest = await offsetChangeAfterInsert {
      await sendTrackpadPhase(in: window, at: point, deltas: [.zero], phase: .mayBegin)
      await sendTrackpadPhase(in: window, at: point, deltas: [.zero], phase: .cancelled)
    }
    // Control: a swipe that moves the rows clears the anchor, so the offset no longer follows the
    // inserted row. Rows bound after the insert may still correct the offset by their measured size,
    // so the control only requires that it moves by much less than the anchored case.
    // Without it the check above would also pass if the events never reached the list.
    let swipe = await offsetChangeAfterInsert {
      await sendTrackpadPhase(in: window, at: point, deltas: [.zero], phase: .mayBegin)
      await sendTrackpadPhase(in: window, at: point, deltas: [CGSize(width: 0, height: -4)], phase: .began)
      await sendTrackpadPhase(in: window, at: point, deltas: Array(repeating: CGSize(width: 0, height: -10), count: 4), phase: .changed)
      await sendTrackpadPhase(in: window, at: point, deltas: [.zero], phase: .ended)
    }
    recordUnlessDisplayAsleep(
      "listFix.trackpadRestKeepsAnchor",
      passed: rest.after - rest.before > 20 && abs(swipe.after - swipe.before) < (rest.after - rest.before) / 2,
      detail: "rest: offsetY \(rest.before)->\(rest.after); swipe: offsetY \(swipe.before)->\(swipe.after)"
    )
    _ = evalJS("globalThis.__nitroListBridge.setAnchor(undefined, undefined); 'ok'")
  }
}
