import AppKit
import Foundation
import NitroUIRenderer

/// List cell bookkeeping across snapshot applies, viewport filling, and scroll edge cases on the
/// List tab.
extension SelfTestRunner {
  func runListFixChecks(window: NSWindow, contentView: NSView) async {
    guard await clickTab("Tab:List", in: window, contentView: contentView) else { return }
    await resetListFixture(contentView: contentView)

    await runListCellAccountingChecks(contentView: contentView)
    await runListShortRowFillChecks(contentView: contentView)
    runOverlayScrollerChecks(contentView: contentView)

    await resetListFixture(contentView: contentView)
  }

  private func listMetrics(in contentView: NSView) -> NitroListMetrics? {
    contentView.layoutSubtreeIfNeeded()
    return NitroListDiagnostics.inspect(in: contentView).first
  }

  private func resetListFixture(contentView: NSView) async {
    _ = evalJS("globalThis.__nitroListBridge.setAnchor(undefined, undefined); 'ok'")
    _ = evalJS("globalThis.__nitroListBridge.setEstimatedItemSize(56); 'ok'")
    _ = evalJS("globalThis.__nitroListBridge.loadBulk(60); 'ok'")
    await sleepMs(120)
    NitroListDiagnostics.scrollList(at: 0, in: contentView, to: .zero)
    await sleepMs(60)
  }

  /// Every cell view in the document view is active, pooled, or fading out; anything else leaked.
  private func cellAccounting(_ metrics: NitroListMetrics?) -> (balanced: Bool, detail: String) {
    guard let metrics else { return (false, "no list") }
    let tracked = metrics.activeCellCount + metrics.pooledCellCount + metrics.outgoingCellCount
    return (
      metrics.mountedCellViewCount == tracked,
      "mounted=\(metrics.mountedCellViewCount) active=\(metrics.activeCellCount) pooled=\(metrics.pooledCellCount) outgoing=\(metrics.outgoingCellCount) blank=\(metrics.blankVisibleRowCount) offsetY=\(metrics.scrollOffset.y) max=\(metrics.maxScrollOffset.y)"
    )
  }

  // MARK: - Snapshot apply keeps every cell tracked

  private func runListCellAccountingChecks(contentView: NSView) async {
    // Anchored inserts move the anchor's offset while the snapshot applies, both for an anchor in
    // the middle and for one stuck to the bottom like a chat.
    for (key, alignment) in [("r-30", 0.5), ("r-59", 1.0)] {
      _ = evalJS("globalThis.__nitroListBridge.setAnchor('card', '\(key)', \(alignment)); 'ok'")
      await sleepMs(150)
      var details: [String] = []
      var balanced = true
      for _ in 0 ..< 3 {
        _ = evalJS("globalThis.__nitroListBridge.insertFirst(); 'ok'")
        // Animated applies recycle fading-out rows 0.2 s later.
        await sleepMs(350)
        let accounting = cellAccounting(listMetrics(in: contentView))
        balanced = balanced && accounting.balanced
        details.append(accounting.detail)
      }
      let blank = listMetrics(in: contentView)?.blankVisibleRowCount ?? -1
      record(
        "listFix.anchoredInsertKeepsCellsTracked.\(key)",
        passed: balanced && blank == 0,
        detail: details.joined(separator: " | ")
      )
      _ = evalJS("globalThis.__nitroListBridge.setAnchor(undefined, undefined); 'ok'")
      _ = evalJS("globalThis.__nitroListBridge.loadBulk(60); 'ok'")
      await sleepMs(120)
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
}
