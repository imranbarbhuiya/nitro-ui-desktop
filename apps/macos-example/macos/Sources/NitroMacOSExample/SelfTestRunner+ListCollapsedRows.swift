import AppKit
import Foundation
@_spi(Testing) import NitroUIRenderer

/// What the app saw each time it handled an event, and each time a timer fired, while a list
/// bound rows over several turns.
@MainActor
private final class ListFillProbe {
  struct Sample {
    let activeCells: Int
    let blankRows: Int
    /// Whether a row outside the viewport had a cell.
    let hasOverscanCell: Bool
  }

  var samples: [Sample] = []
  var timerSamples: [Sample] = []
  var isRunning = true
}

/// Rows with an explicit extent of 0 get no cell, one sync renders at most 256 rows, and the native
/// list checks its estimated item size, on the List tab.
extension SelfTestRunner {
  private static let collapsedRowHeight = 40.0
  private static let rowsBeforeRun = 500
  private static let rowsInRun = 49_000
  private static let rowsAfterRun = 500
  /// The vertical list's top content padding on the List tab.
  private static let listTopPadding: CGFloat = 8
  private static let listBottomPadding: CGFloat = 12
  /// Most rows the list renders in one sync.
  private static let rowsPerSync = 256
  /// More cells than a viewport of 40-point rows needs with its overscan.
  private static let cellBound = 64
  private static let thinRowCount = 6_000
  /// Rows of the thin-row fixture that fit the viewport: more than one sync renders.
  private static let thinRowsInView = 400

  func runListCollapsedRowChecks(window: NSWindow, contentView: NSView) async {
    await runCollapsedRunChecks(contentView: contentView)
    await runCollapsedRunAnimationChecks(contentView: contentView)
    await runCollapsedRunAnchorChecks(contentView: contentView)
    await runEveryRowCollapsedChecks(contentView: contentView)
    await runAnchoredSmallEstimateChecks(contentView: contentView)
    await runShrinkingRowChecks(contentView: contentView)
    await runThinRowChecks(window: window, contentView: contentView)
    await runDeferredSyncRetargetChecks(contentView: contentView)
    runEstimatedItemSizeChecks()
  }

  // MARK: - Fixture

  /// Replaces the list's rows with explicit-height rows and returns how long the call took, in ms.
  @discardableResult
  private func loadFixedRows(_ runs: [(count: Int, height: Double)], animated: Bool = false) -> Double {
    let list = runs.map { "[\($0.count),\($0.height)]" }.joined(separator: ",")
    let start = CACurrentMediaTime()
    _ = evalJS("globalThis.__nitroListBridge.loadFixedRows([\(list)], \(animated)); 'ok'")
    return (CACurrentMediaTime() - start) * 1000
  }

  /// 500 rows, a run of 49,000 rows of `height`, and 500 more rows.
  private func rowsAroundRun(height: Double) -> [(count: Int, height: Double)] {
    [
      (Self.rowsBeforeRun, Self.collapsedRowHeight),
      (Self.rowsInRun, height),
      (Self.rowsAfterRun, Self.collapsedRowHeight),
    ]
  }

  /// Scrolls the list and returns how long the call took, in ms.
  @discardableResult
  private func scrollList(in contentView: NSView, toY y: CGFloat) -> Double {
    let start = CACurrentMediaTime()
    NitroListDiagnostics.scrollList(at: 0, in: contentView, to: CGPoint(x: 0, y: y))
    return (CACurrentMediaTime() - start) * 1000
  }

  /// The row's index in the data source. Its accessibility index leaves collapsed rows out.
  private func dataIndex(of row: NSView) -> Int {
    NitroListDiagnostics.rowIndex(of: row) ?? -1
  }

  /// The bound rows' frames in the list's document view, by index in the data source.
  private func listRowFrames(in contentView: NSView) -> [Int: NSRect] {
    var frames: [Int: NSRect] = [:]
    for row in listRowViews(in: contentView) {
      frames[dataIndex(of: row)] = row.frame
    }
    return frames
  }

  /// The row count the list reports to accessibility, and each bound row's accessibility index
  /// by its index in the data source.
  private func listAccessibilityRows(in contentView: NSView) -> (count: Int, indices: [Int: Int]) {
    let list = allSubviews(in: contentView).first { $0.accessibilityRole() == .list }
    var indices: [Int: Int] = [:]
    for row in listRowViews(in: contentView) {
      indices[dataIndex(of: row)] = row.accessibilityIndex()
    }
    return (list?.accessibilityRowCount() ?? -1, indices)
  }

  /// Whether row `first` ends where row `second` starts.
  private func rowsMeet(_ first: Int, _ second: Int, in frames: [Int: NSRect]) -> Bool {
    guard let upper = frames[first], let lower = frames[second] else { return false }
    return abs(upper.maxY - lower.minY) < 0.5
  }

  /// Waits until the list has stopped binding rows and shows no blank row.
  private func waitForListToSettle(in contentView: NSView, attempts: Int = 400) async -> Bool {
    var lastBound = -1
    var quietPolls = 0
    return await waitUntil(attempts: attempts) {
      guard let metrics = self.listMetrics(in: contentView) else { return false }
      quietPolls = metrics.rowsBoundCount == lastBound && metrics.blankVisibleRowCount == 0 ? quietPolls + 1 : 0
      lastBound = metrics.rowsBoundCount
      return quietPolls >= 3
    }
  }

  private func format(_ ms: Double) -> String {
    String(format: "%.1f", ms)
  }

  /// How many rows have a cell, and the first and last of them.
  private func describeRows(_ frames: [Int: NSRect]) -> String {
    guard let first = frames.keys.min(), let last = frames.keys.max() else { return "none" }
    return "\(frames.count) in \(first)...\(last)"
  }

  // MARK: - A collapsed run of rows

  private func runCollapsedRunChecks(contentView: NSView) async {
    let lead = Self.rowsBeforeRun
    let run = Self.rowsInRun
    let total = lead + run + Self.rowsAfterRun
    let rowHeight = CGFloat(Self.collapsedRowHeight)
    // The scroll offset that puts the first row after the collapsed run at the top of the viewport.
    let runOffset = CGFloat(lead) * rowHeight
    let before = listMetrics(in: contentView)
    let cellsBefore = before?.liveCellCount ?? 0
    let boundBefore = before?.rowsBoundCount ?? 0

    let loadMs = loadFixedRows(rowsAroundRun(height: 0))
    _ = await waitUntil { self.listMetrics(in: contentView)?.totalItemCount == total }
    let loaded = listMetrics(in: contentView)
    let viewport = loaded?.viewportSize.height ?? 0
    let expectedContent = Self.listTopPadding + CGFloat(total - run) * rowHeight + Self.listBottomPadding

    // The last rows before the run at the top of the viewport, the rows after it right below.
    let jumpMs = scrollList(in: contentView, toY: runOffset - 120)
    await sleepMs(40)
    let atRun = listMetrics(in: contentView)
    let frames = listRowFrames(in: contentView)
    let cellsInRun = frames.keys.filter { $0 >= lead && $0 < lead + run }.count
    let cellsCreated = (atRun?.liveCellCount ?? Int.max) - cellsBefore
    let rowsBound = (atRun?.rowsBoundCount ?? Int.max) - boundBefore
    let spansRun = atRun?.visibleRange.map { $0.lowerBound < lead && $0.upperBound >= lead + run } ?? false
    record(
      "listCollapsed.runGetsNoCells",
      passed: loaded?.totalItemCount == total
        && abs((loaded?.contentSize.height ?? 0) - expectedContent) < 1
        && rowsMeet(lead - 1, lead + run, in: frames)
        && cellsInRun == 0
        && spansRun
        && atRun?.blankVisibleRowCount == 0
        && cellAccounting(atRun).balanced
        && cellsCreated <= Self.cellBound
        && rowsBound <= 2 * Self.cellBound,
      detail: "rows=\(total) collapsed=\(run) load=\(format(loadMs))ms jumpToRun=\(format(jumpMs))ms cellsCreated=\(cellsCreated) "
        + "rowsBound=\(rowsBound) cellsInRun=\(cellsInRun) rowsMeet=\(rowsMeet(lead - 1, lead + run, in: frames)) "
        + "visible=\(String(describing: atRun?.visibleRange)) content=\(String(describing: loaded?.contentSize.height)) "
        + "expectedContent=\(expectedContent) \(cellAccounting(atRun).detail)"
    )

    // Across the run and back in steps.
    let steps = Array(stride(from: runOffset - viewport - 80, through: runOffset + 200, by: 60))
    var mostBlank = 0
    var mostActive = 0
    var balanced = true
    var firstVisible: [Int] = []
    var slowestStepMs = 0.0
    for y in steps + steps.reversed() {
      slowestStepMs = max(slowestStepMs, scrollList(in: contentView, toY: y))
      let metrics = listMetrics(in: contentView)
      mostBlank = max(mostBlank, metrics?.blankVisibleRowCount ?? Int.max)
      mostActive = max(mostActive, metrics?.activeCellCount ?? Int.max)
      balanced = balanced && cellAccounting(metrics).balanced
      firstVisible.append(metrics?.visibleRange?.lowerBound ?? -1)
    }
    let afterScroll = listMetrics(in: contentView)
    let cellsAfterScroll = (afterScroll?.liveCellCount ?? Int.max) - cellsBefore
    let crossed = (firstVisible.first ?? Int.max) < lead && firstVisible.contains { $0 >= lead + run }
      && (firstVisible.last ?? Int.max) < lead
    record(
      "listCollapsed.scrollAcrossRun",
      passed: mostBlank == 0 && balanced && crossed && mostActive <= Self.cellBound && cellsAfterScroll <= Self.cellBound,
      detail: "steps=\(steps.count * 2) mostBlank=\(mostBlank) mostActive=\(mostActive) cellsCreated=\(cellsAfterScroll) "
        + "slowestStep=\(format(slowestStepMs))ms firstVisible=\(firstVisible.first ?? -1)...\(firstVisible.max() ?? -1)...\(firstVisible.last ?? -1) "
        + cellAccounting(afterScroll).detail
    )

    // The run expands, then collapses again. Nothing anchors the list, so the offset stays.
    scrollList(in: contentView, toY: runOffset - 120)
    // A second sync at the same offset adds the overscan rows a jump leaves out.
    scrollList(in: contentView, toY: runOffset - 120)
    await sleepMs(40)
    let collapsed = listMetrics(in: contentView)
    let collapsedAccessibility = listAccessibilityRows(in: contentView)

    // Scrolls that leave the range of rows as it is don't walk the run again. A row edge can pass
    // one end of the range during these five small scrolls, at most once per end.
    var syncsPerScroll: [Int] = []
    for step in 1 ... 5 {
      let syncsBefore = listMetrics(in: contentView)?.fullSyncCount ?? 0
      scrollList(in: contentView, toY: runOffset - 120 + CGFloat(step) * 0.2)
      syncsPerScroll.append((listMetrics(in: contentView)?.fullSyncCount ?? Int.max) - syncsBefore)
    }
    let unchanged = listMetrics(in: contentView)
    record(
      "listCollapsed.unchangedRangeSkipsSync",
      passed: syncsPerScroll.filter { $0 == 0 }.count >= 3 && unchanged?.blankVisibleRowCount == 0
        && unchanged?.activeCellCount == collapsed?.activeCellCount,
      detail: "fullSyncsPerScroll=\(syncsPerScroll) rowsInRange=\(String(describing: unchanged?.visibleRange)) "
        + "active=\(String(describing: unchanged?.activeCellCount))"
    )
    scrollList(in: contentView, toY: runOffset - 120)
    let expandMs = loadFixedRows(rowsAroundRun(height: Self.collapsedRowHeight))
    _ = await waitUntil { (self.listMetrics(in: contentView)?.contentSize.height ?? 0) > 1_000_000 }
    let expanded = listMetrics(in: contentView)
    let expandedFrames = listRowFrames(in: contentView)
    let expandedAccessibility = listAccessibilityRows(in: contentView)
    // VoiceOver counts the rows that show: the row after the collapsed run is row 501 of 1,000.
    record(
      "listCollapsed.accessibilitySkipsCollapsedRows",
      passed: collapsedAccessibility.count == total - run
        && collapsedAccessibility.indices[lead - 1] == lead - 1
        && collapsedAccessibility.indices[lead + run] == lead
        && expandedAccessibility.count == total
        && expandedAccessibility.indices[lead - 1] == lead - 1
        && expandedAccessibility.indices[lead] == lead,
      detail: "collapsed: rowCount=\(collapsedAccessibility.count) row\(lead - 1)=\(String(describing: collapsedAccessibility.indices[lead - 1])) "
        + "row\(lead + run)=\(String(describing: collapsedAccessibility.indices[lead + run])) | expanded: rowCount=\(expandedAccessibility.count) "
        + "row\(lead)=\(String(describing: expandedAccessibility.indices[lead]))"
    )
    let expandedOk = rowsMeet(lead - 1, lead, in: expandedFrames)
      && expandedFrames[lead + run] == nil
      && expanded?.blankVisibleRowCount == 0
      && abs((expanded?.scrollOffset.y ?? 0) - (collapsed?.scrollOffset.y ?? -1)) < 0.5

    let collapseMs = loadFixedRows(rowsAroundRun(height: 0))
    _ = await waitUntil { (self.listMetrics(in: contentView)?.contentSize.height ?? 0) < 1_000_000 }
    let recollapsed = listMetrics(in: contentView)
    let recollapsedFrames = listRowFrames(in: contentView)
    let recollapsedOk = rowsMeet(lead - 1, lead + run, in: recollapsedFrames)
      && recollapsedFrames[lead] == nil
      && recollapsed?.blankVisibleRowCount == 0
      && recollapsed?.activeCellCount == collapsed?.activeCellCount
      && abs((recollapsed?.scrollOffset.y ?? 0) - (collapsed?.scrollOffset.y ?? -1)) < 0.5
      && cellAccounting(recollapsed).balanced
    let cellsAfterExpand = (recollapsed?.liveCellCount ?? Int.max) - cellsBefore
    record(
      "listCollapsed.expandAndCollapseRun",
      passed: expandedOk && recollapsedOk && cellsAfterExpand <= Self.cellBound,
      detail: "expand=\(format(expandMs))ms collapse=\(format(collapseMs))ms cellsCreated=\(cellsAfterExpand) "
        + "offsetY \(String(describing: collapsed?.scrollOffset.y))->\(String(describing: expanded?.scrollOffset.y))"
        + "->\(String(describing: recollapsed?.scrollOffset.y)) expandedRows=\(describeRows(expandedFrames)) "
        + "recollapsedRows=\(describeRows(recollapsedFrames)) blank=\(String(describing: expanded?.blankVisibleRowCount))/"
        + "\(String(describing: recollapsed?.blankVisibleRowCount)) \(cellAccounting(recollapsed).detail)"
    )
  }

  /// With an animated snapshot, rows that expand fade in like inserted rows and rows that collapse
  /// fade out like deleted ones. The run ends the list here, so the rows that expand take cells
  /// from the pool: a cell that was on screen just before a snapshot shows no fade, for inserted
  /// rows too.
  private func runCollapsedRunAnimationChecks(contentView: NSView) async {
    let lead = Self.rowsBeforeRun
    let run = Self.rowsInRun
    let reduceMotion = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    func rows(runHeight: Double) -> [(count: Int, height: Double)] {
      [(lead, Self.collapsedRowHeight), (run, runHeight)]
    }

    loadFixedRows(rows(runHeight: 0))
    _ = await waitUntil { self.listMetrics(in: contentView)?.totalItemCount == lead + run }
    let maxY = listMetrics(in: contentView)?.maxScrollOffset.y ?? 0
    scrollList(in: contentView, toY: maxY)
    scrollList(in: contentView, toY: maxY)
    await sleepMs(40)
    let collapsedFrames = listRowFrames(in: contentView)

    loadFixedRows(rows(runHeight: Self.collapsedRowHeight), animated: true)
    // During the first half of the 0.2 s fade, only the rows that expanded are mostly transparent.
    var fadingRows = Set<Int>()
    let fadeSampleEnd = CACurrentMediaTime() + 0.15
    while CACurrentMediaTime() < fadeSampleEnd {
      for row in listRowViews(in: contentView) where (row.layer?.presentation()?.opacity ?? 1) < 0.5 {
        fadingRows.insert(dataIndex(of: row))
      }
      await sleepMs(8)
    }
    await sleepMs(250)
    let expanded = listMetrics(in: contentView)
    let expandedFrames = listRowFrames(in: contentView)
    let onlyRunRowsFade = fadingRows.allSatisfy { $0 >= lead }
    let allOpaque = listRowViews(in: contentView).allSatisfy { $0.alphaValue == 1 }

    loadFixedRows(rows(runHeight: 0), animated: true)
    var mostOutgoing = 0
    let outgoingSampleEnd = CACurrentMediaTime() + 0.12
    while CACurrentMediaTime() < outgoingSampleEnd {
      mostOutgoing = max(mostOutgoing, listMetrics(in: contentView)?.outgoingCellCount ?? 0)
      await sleepMs(8)
    }
    await sleepMs(300)
    let recollapsed = listMetrics(in: contentView)
    let recollapsedFrames = listRowFrames(in: contentView)
    record(
      "listCollapsed.expandFadesInCollapseFadesOut",
      passed: (collapsedFrames.keys.max() ?? Int.max) == lead - 1
        && onlyRunRowsFade && allOpaque
        && rowsMeet(lead - 1, lead, in: expandedFrames)
        && (reduceMotion ? fadingRows.isEmpty && mostOutgoing == 0 : !fadingRows.isEmpty && mostOutgoing > 0)
        && recollapsed?.outgoingCellCount == 0
        && recollapsed?.blankVisibleRowCount == 0
        && (recollapsedFrames.keys.max() ?? Int.max) == lead - 1
        && cellAccounting(recollapsed).balanced,
      detail: "reduceMotion=\(reduceMotion) collapsedRows=\(describeRows(collapsedFrames)) expandedRows=\(describeRows(expandedFrames)) "
        + "fadingRows=\(fadingRows.sorted()) allOpaqueAfter=\(allOpaque) outgoingWhileCollapsing=\(mostOutgoing) "
        + "recollapsedRows=\(describeRows(recollapsedFrames)) blank=\(String(describing: expanded?.blankVisibleRowCount))/"
        + "\(String(describing: recollapsed?.blankVisibleRowCount)) \(cellAccounting(recollapsed).detail)"
    )
  }

  /// An anchor on the row after the run, and on a row inside it, with the run collapsed and expanded.
  private func runCollapsedRunAnchorChecks(contentView: NSView) async {
    let lead = Self.rowsBeforeRun
    let run = Self.rowsInRun
    let rowHeight = CGFloat(Self.collapsedRowHeight)
    let runOffset = CGFloat(lead) * rowHeight
    let rowInRun = lead + run / 2

    func anchor(_ row: Int) async -> NitroListMetrics? {
      _ = evalJS("globalThis.__nitroListBridge.setAnchor('fixed', 'f-\(row)', 0); 'ok'")
      await sleepMs(150)
      return listMetrics(in: contentView)
    }
    /// Where the row's top is below the top of the viewport.
    func topInViewport(_ row: Int, _ metrics: NitroListMetrics?) -> CGFloat? {
      guard let frame = listRowFrames(in: contentView)[row], let metrics else { return nil }
      return frame.minY - metrics.scrollOffset.y
    }

    loadFixedRows(rowsAroundRun(height: 0))
    _ = await waitUntil { self.listMetrics(in: contentView)?.totalItemCount == lead + run + Self.rowsAfterRun }
    scrollList(in: contentView, toY: 0)
    let afterRun = await anchor(lead + run)
    let afterRunTop = topInViewport(lead + run, afterRun)
    // A collapsed row has no cell; the list scrolls to where it is, between the rows around the run.
    let inRun = await anchor(rowInRun)
    let inRunFrames = listRowFrames(in: contentView)
    loadFixedRows(rowsAroundRun(height: Self.collapsedRowHeight))
    await sleepMs(200)
    let expanded = listMetrics(in: contentView)
    let expandedTop = topInViewport(rowInRun, expanded)
    loadFixedRows(rowsAroundRun(height: 0))
    await sleepMs(200)
    let recollapsed = listMetrics(in: contentView)
    let recollapsedFrames = listRowFrames(in: contentView)
    _ = evalJS("globalThis.__nitroListBridge.setAnchor(undefined, undefined); 'ok'")
    await sleepMs(80)

    func isNear(_ value: CGFloat?, _ expected: CGFloat) -> Bool {
      value.map { abs($0 - expected) < 1 } ?? false
    }
    record(
      "listCollapsed.anchorAroundRun",
      passed: isNear(afterRun?.scrollOffset.y, runOffset) && isNear(afterRunTop, Self.listTopPadding)
        && isNear(inRun?.scrollOffset.y, runOffset) && inRunFrames[rowInRun] == nil
        && rowsMeet(lead - 1, lead + run, in: inRunFrames) && inRun?.blankVisibleRowCount == 0
        && isNear(expanded?.scrollOffset.y, CGFloat(rowInRun) * rowHeight) && isNear(expandedTop, Self.listTopPadding)
        && expanded?.blankVisibleRowCount == 0
        && isNear(recollapsed?.scrollOffset.y, runOffset) && rowsMeet(lead - 1, lead + run, in: recollapsedFrames)
        && recollapsed?.blankVisibleRowCount == 0 && cellAccounting(recollapsed).balanced,
      detail: "afterRun: offsetY=\(String(describing: afterRun?.scrollOffset.y)) top=\(String(describing: afterRunTop)) | "
        + "inRun: offsetY=\(String(describing: inRun?.scrollOffset.y)) hasCell=\(inRunFrames[rowInRun] != nil) "
        + "blank=\(String(describing: inRun?.blankVisibleRowCount)) | expanded: offsetY=\(String(describing: expanded?.scrollOffset.y)) "
        + "top=\(String(describing: expandedTop)) blank=\(String(describing: expanded?.blankVisibleRowCount)) | "
        + "recollapsed: offsetY=\(String(describing: recollapsed?.scrollOffset.y)) \(cellAccounting(recollapsed).detail)"
    )
  }

  // MARK: - Every row collapsed

  private func runEveryRowCollapsedChecks(contentView: NSView) async {
    let total = Self.rowsBeforeRun + Self.rowsInRun + Self.rowsAfterRun
    scrollList(in: contentView, toY: 0)
    let before = listMetrics(in: contentView)
    let cellsBefore = before?.liveCellCount ?? 0
    let boundBefore = before?.rowsBoundCount ?? 0

    let collapseMs = loadFixedRows([(total, 0)])
    _ = await waitUntil { self.listMetrics(in: contentView)?.activeCellCount == 0 }
    let collapsed = listMetrics(in: contentView)
    let rowsBound = (collapsed?.rowsBoundCount ?? Int.max) - boundBefore

    let expandMs = loadFixedRows([(total, Self.collapsedRowHeight)])
    _ = await waitUntil { (self.listMetrics(in: contentView)?.contentSize.height ?? 0) > 1_000_000 }
    let expanded = listMetrics(in: contentView)
    let expandedFrames = listRowFrames(in: contentView)

    loadFixedRows([(total, 0)])
    _ = await waitUntil { self.listMetrics(in: contentView)?.activeCellCount == 0 }
    let recollapsed = listMetrics(in: contentView)
    let cellsCreated = (recollapsed?.liveCellCount ?? Int.max) - cellsBefore
    record(
      "listCollapsed.everyRowCollapsed",
      passed: collapsed?.totalItemCount == total && collapsed?.activeCellCount == 0 && rowsBound == 0
        && collapsed?.blankVisibleRowCount == 0 && collapsed?.maxScrollOffset.y == 0
        && expandedFrames[0]?.minY == Self.listTopPadding && expanded?.blankVisibleRowCount == 0
        && (expanded?.activeCellCount ?? Int.max) <= Self.cellBound
        && recollapsed?.activeCellCount == 0 && recollapsed?.blankVisibleRowCount == 0
        && cellAccounting(recollapsed).balanced && cellsCreated <= Self.cellBound,
      detail: "rows=\(total) collapseAll=\(format(collapseMs))ms rowsBound=\(rowsBound) active=\(String(describing: collapsed?.activeCellCount)) "
        + "blank=\(String(describing: collapsed?.blankVisibleRowCount)) expandAll=\(format(expandMs))ms "
        + "expandedActive=\(String(describing: expanded?.activeCellCount)) cellsCreated=\(cellsCreated) \(cellAccounting(recollapsed).detail)"
    )
  }

  // MARK: - An anchored list with a small estimate

  /// A list pinned to its last row, with an estimate far below what its rows measure, has more
  /// rows in its range than one sync renders. The sync renders the ones next to the anchored row,
  /// which are the ones in view once they are measured.
  private func runAnchoredSmallEstimateChecks(contentView: NSView) async {
    let count = 2_000
    let lastKey = evalJS("globalThis.__nitroListBridge.prepareUnmeasuredRows(\(count))") ?? ""
    _ = evalJS("globalThis.__nitroListBridge.setEstimatedItemSize(0.5); 'ok'")
    _ = evalJS("globalThis.__nitroListBridge.setAnchor('card', '\(lastKey)', 1); 'ok'")
    await sleepMs(150)
    let boundBefore = listMetrics(in: contentView)?.rowsBoundCount ?? 0

    _ = evalJS("globalThis.__nitroListBridge.loadPreparedRows(); 'ok'")
    let first = listMetrics(in: contentView)
    let firstFrames = listRowFrames(in: contentView)
    let rowsBound = (first?.rowsBoundCount ?? Int.max) - boundBefore
    /// How far the last row's bottom edge is from the bottom of the padded viewport.
    func lastRowGap(_ metrics: NitroListMetrics?, _ frames: [Int: NSRect]) -> CGFloat? {
      guard let metrics, let frame = frames[count - 1] else { return nil }
      return metrics.scrollOffset.y + metrics.viewportSize.height - Self.listBottomPadding - frame.maxY
    }
    let firstGap = lastRowGap(first, firstFrames)

    let settled = await waitForListToSettle(in: contentView)
    let final = listMetrics(in: contentView)
    let finalFrames = listRowFrames(in: contentView)
    let finalGap = lastRowGap(final, finalFrames)
    record(
      "listCollapsed.anchoredSmallEstimateShowsAnchor",
      passed: first?.totalItemCount == count
        // The budget ran out, and went to the rows that end up in view.
        && rowsBound == Self.rowsPerSync
        && first?.blankVisibleRowCount == 0
        && firstGap.map { abs($0) < 1 } == true
        && settled && final?.blankVisibleRowCount == 0
        && finalGap.map { abs($0) < 1 } == true
        && cellAccounting(final).balanced,
      detail: "rows=\(count) estimate=0.5 firstSync: rowsBound=\(rowsBound) blank=\(String(describing: first?.blankVisibleRowCount)) "
        + "rows=\(describeRows(firstFrames)) visible=\(String(describing: first?.visibleRange)) lastRowGap=\(String(describing: firstGap)) | "
        + "settled: blank=\(String(describing: final?.blankVisibleRowCount)) rows=\(describeRows(finalFrames)) "
        + "lastRowGap=\(String(describing: finalGap)) \(cellAccounting(final).detail)"
    )
    _ = evalJS("globalThis.__nitroListBridge.setAnchor(undefined, undefined); 'ok'")
    _ = evalJS("globalThis.__nitroListBridge.setEstimatedItemSize(56); 'ok'")
    await sleepMs(150)
    // Back to the top, where the next checks start.
    loadFixedRows([(60, Self.collapsedRowHeight)])
    scrollList(in: contentView, toY: 0)
    await sleepMs(80)
  }

  // MARK: - Self-sizing rows that shrink to no height

  /// A self-sizing row that measures 0 keeps its cell (its content may grow again), so every row
  /// of this fixture ends up with one. A snapshot that renders them all again still renders at most
  /// 256 rows per sync.
  private func runShrinkingRowChecks(contentView: NSView) async {
    let count = 400
    scrollList(in: contentView, toY: 0)
    let boundBefore = listMetrics(in: contentView)?.rowsBoundCount ?? 0
    let mountStart = CACurrentMediaTime()
    _ = evalJS("globalThis.__nitroListBridge.loadShrinkingRows(\(count)); 'ok'")
    let mounted = await waitUntil(attempts: 800) { self.listMetrics(in: contentView)?.activeCellCount == count }
    let mountMs = (CACurrentMediaTime() - mountStart) * 1000
    let afterMount = listMetrics(in: contentView)
    await sleepMs(100)

    // New versions for every row. All 400 are in range, their rows having no height, and render again.
    let applyStart = CACurrentMediaTime()
    _ = evalJS("globalThis.__nitroListBridge.loadShrinkingRows(\(count)); 'ok'")
    let applyMs = (CACurrentMediaTime() - applyStart) * 1000
    let rebound = await waitUntil(attempts: 800) {
      guard let metrics = self.listMetrics(in: contentView) else { return false }
      return metrics.activeCellCount == count && metrics.deferredSyncCount > (afterMount?.deferredSyncCount ?? 0)
    }
    await sleepMs(100)
    let final = listMetrics(in: contentView)
    record(
      "listCollapsed.shrunkRowsRenderOverTurns",
      passed: mounted && rebound && (final?.mostRowsBoundInOneSync ?? Int.max) <= Self.rowsPerSync
        && cellAccounting(final).balanced,
      detail: "rows=\(count) allCellsAfter=\(format(mountMs))ms boundWhileMounting=\((afterMount?.rowsBoundCount ?? 0) - boundBefore) "
        + "applyCall=\(format(applyMs))ms mostRowsInOneSync=\(String(describing: final?.mostRowsBoundInOneSync)) "
        + "deferredSyncs=\((final?.deferredSyncCount ?? 0) - (afterMount?.deferredSyncCount ?? 0)) \(cellAccounting(final).detail)"
    )
  }

  // MARK: - Rows thinner than a point

  /// The height that puts 400 rows in the list's viewport.
  private func thinRowHeight(in contentView: NSView) -> Double {
    let viewport = Double(listMetrics(in: contentView)?.viewportSize.height ?? 0)
    return max(0.05, (viewport / Double(Self.thinRowsInView) * 1000).rounded() / 1000)
  }

  /// Whether a row outside the viewport has a cell.
  private func hasOverscanCell(in contentView: NSView) -> Bool {
    let visible = listMetrics(in: contentView)?.visibleRange
    return listRowViews(in: contentView).contains { !(visible?.contains(dataIndex(of: $0)) ?? false) }
  }

  /// Hundreds of rows a fraction of a point tall are in view at once, each with a cell by design.
  /// They arrive over several turns of the main run loop, the rows in view first, and the run loop
  /// does other work in between.
  private func runThinRowChecks(window: NSWindow, contentView: NSView) async {
    loadFixedRows([(60, Self.collapsedRowHeight)])
    await sleepMs(80)
    scrollList(in: contentView, toY: 0)
    await sleepMs(40)
    let syncsBefore = listMetrics(in: contentView)?.deferredSyncCount ?? 0
    let thinHeight = thinRowHeight(in: contentView)

    // Events the app handles while the list fills, each posted once the last one was handled and
    // the main queue ran again.
    let probe = ListFillProbe()
    let probeSubtype: Int16 = 0x4C52
    let postProbeEvent = {
      guard let event = NSEvent.otherEvent(
        with: .applicationDefined,
        location: .zero,
        modifierFlags: [],
        timestamp: ProcessInfo.processInfo.systemUptime,
        windowNumber: 0,
        context: nil,
        subtype: probeSubtype,
        data1: 0,
        data2: 0
      ) else { return }
      NSApp.postEvent(event, atStart: false)
    }
    let monitor = NSEvent.addLocalMonitorForEvents(matching: .applicationDefined) { [weak self] event in
      guard event.subtype.rawValue == probeSubtype else { return event }
      MainActor.assumeIsolated {
        guard let self, probe.isRunning else { return }
        if let metrics = self.listMetrics(in: contentView) {
          probe.samples.append(ListFillProbe.Sample(
            activeCells: metrics.activeCellCount,
            blankRows: metrics.blankVisibleRowCount,
            hasOverscanCell: self.hasOverscanCell(in: contentView)
          ))
        }
        DispatchQueue.main.async(execute: postProbeEvent)
      }
      return nil
    }
    // A timer beside the events. It fires between any two turns; a queued event reaches the app
    // between some of them, depending on what else the run loop has to do.
    let ticker = Timer(timeInterval: 0.01, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated {
        guard probe.isRunning, let self, let metrics = self.listMetrics(in: contentView) else { return }
        probe.timerSamples.append(ListFillProbe.Sample(
          activeCells: metrics.activeCellCount,
          blankRows: metrics.blankVisibleRowCount,
          hasOverscanCell: self.hasOverscanCell(in: contentView)
        ))
      }
    }
    RunLoop.main.add(ticker, forMode: .common)
    defer {
      probe.isRunning = false
      ticker.invalidate()
      if let monitor {
        NSEvent.removeMonitor(monitor)
      }
    }

    postProbeEvent()
    let loadMs = loadFixedRows([(Self.thinRowCount, thinHeight)])
    let afterLoad = listMetrics(in: contentView)
    let filledAtTop = await waitForListToSettle(in: contentView)
    let atTop = listMetrics(in: contentView)
    probe.isRunning = false
    let rowsInView = Int(Double(atTop?.viewportSize.height ?? 0) / thinHeight)
    let filledActive = atTop?.activeCellCount ?? 0
    // Handled while rows were still missing: the main thread ran timers or events between the
    // list's turns. The list has more cells after each turn, so the counts tell the turns apart.
    let duringFill = probe.samples.filter { $0.activeCells >= Self.rowsPerSync && $0.activeCells < filledActive }
    let turnsSeenByEvents = Set(duringFill.map(\.activeCells)).count
    let timerDuringFill = probe.timerSamples.filter { $0.activeCells >= Self.rowsPerSync && $0.activeCells < filledActive }
    let turnsSeenByTimer = Set(timerDuringFill.map(\.activeCells)).count
    // A row outside the viewport never has a cell while a row inside it has none.
    let samplesDuringFill = duringFill + timerDuringFill
    let overscanFirst = samplesDuringFill.filter { $0.blankRows > 0 && $0.hasOverscanCell }.count
    let deferredSyncs = (atTop?.deferredSyncCount ?? 0) - syncsBefore
    record(
      "listCollapsed.thinRowsArriveOverTurns",
      passed: filledAtTop
        && afterLoad?.activeCellCount == Self.rowsPerSync
        && atTop?.mostRowsBoundInOneSync == Self.rowsPerSync
        && filledActive >= rowsInView && rowsInView > Self.rowsPerSync
        && deferredSyncs >= 1
        && (turnsSeenByTimer >= 1 || turnsSeenByEvents >= 1)
        // Samples with rows still blank exist, and none of them has a cell outside the viewport.
        && samplesDuringFill.contains { $0.blankRows > 0 } && overscanFirst == 0
        && atTop?.blankVisibleRowCount == 0
        && cellAccounting(atTop).balanced,
      detail: "rows=\(Self.thinRowCount)x\(thinHeight)pt rowsInView=\(rowsInView) loadCall=\(format(loadMs))ms "
        + "activeAfterLoadCall=\(String(describing: afterLoad?.activeCellCount)) activeWhenFilled=\(filledActive) "
        + "mostRowsInOneSync=\(String(describing: atTop?.mostRowsBoundInOneSync)) deferredSyncs=\(deferredSyncs) "
        + "eventsHandled=\(probe.samples.count) eventsDuringFill=\(duringFill.count) turnsSeenByEvents=\(turnsSeenByEvents) turnsSeenByTimer=\(turnsSeenByTimer) "
        + "activeSeenByEvents=\(Array(Set(duringFill.map(\.activeCells))).sorted()) overscanBeforeVisible=\(overscanFirst) "
        + cellAccounting(atTop).detail
    )

    // A jump into the middle has rows on both sides of the viewport to bind. Two syncs render up
    // to 512 rows, enough for the 400 in view when those come first.
    let middle = CGFloat(Double(Self.thinRowCount) * thinHeight / 2)
    let jumpMs = scrollList(in: contentView, toY: middle)
    let afterJump = listMetrics(in: contentView)
    scrollList(in: contentView, toY: middle)
    let afterSecondSync = listMetrics(in: contentView)
    let filledInMiddle = await waitForListToSettle(in: contentView)
    let inMiddle = listMetrics(in: contentView)
    record(
      "listCollapsed.thinRowsInViewFirst",
      passed: filledInMiddle
        && afterJump?.activeCellCount == Self.rowsPerSync
        && afterSecondSync?.activeCellCount == min(2 * Self.rowsPerSync, inMiddle?.activeCellCount ?? 0)
        && afterSecondSync?.blankVisibleRowCount == 0
        && (inMiddle?.activeCellCount ?? 0) >= rowsInView
        && inMiddle?.blankVisibleRowCount == 0
        && inMiddle?.mostRowsBoundInOneSync == Self.rowsPerSync
        && cellAccounting(inMiddle).balanced,
      detail: "jumpCall=\(format(jumpMs))ms afterJump: active=\(String(describing: afterJump?.activeCellCount)) "
        + "blank=\(String(describing: afterJump?.blankVisibleRowCount)) | afterSecondSync: active=\(String(describing: afterSecondSync?.activeCellCount)) "
        + "blank=\(String(describing: afterSecondSync?.blankVisibleRowCount)) | filled: active=\(String(describing: inMiddle?.activeCellCount)) "
        + "visible=\(String(describing: inMiddle?.visibleRange)) \(cellAccounting(inMiddle).detail)"
    )

    // A narrower list renders every row again at its new width: 256 rows per sync, the rows in
    // view first, here with rows on both sides of them.
    let size = window.contentView?.frame.size ?? .zero
    window.setContentSize(NSSize(width: size.width - 60, height: size.height))
    let afterResize = listMetrics(in: contentView)
    let overscanAfterResize = hasOverscanCell(in: contentView)
    let refilled = await waitForListToSettle(in: contentView)
    let narrow = listMetrics(in: contentView)
    let rows = listRowViews(in: contentView)
    let expectedWidth = (narrow?.viewportSize.width ?? 0) - 12
    let widthsMatch = !rows.isEmpty && rows.allSatisfy { row in
      row.subviews.first.map { abs($0.frame.width - expectedWidth) < 0.5 } ?? false
    }
    window.setContentSize(size)
    let restored = await waitForListToSettle(in: contentView)
    let wide = listMetrics(in: contentView)
    record(
      "listCollapsed.thinRowsResizeOverTurns",
      passed: refilled && restored && widthsMatch
        && afterResize?.activeCellCount == Self.rowsPerSync
        && (afterResize?.blankVisibleRowCount ?? 0) > 0 && !overscanAfterResize
        && narrow?.activeCellCount == inMiddle?.activeCellCount && wide?.activeCellCount == inMiddle?.activeCellCount
        && narrow?.blankVisibleRowCount == 0 && wide?.blankVisibleRowCount == 0
        && wide?.mostRowsBoundInOneSync == Self.rowsPerSync
        && cellAccounting(wide).balanced,
      detail: "active \(String(describing: inMiddle?.activeCellCount))->\(String(describing: afterResize?.activeCellCount))->\(String(describing: narrow?.activeCellCount))"
        + "->\(String(describing: wide?.activeCellCount)) blankAfterResize=\(String(describing: afterResize?.blankVisibleRowCount)) "
        + "overscanCellAfterResize=\(overscanAfterResize) widthsMatch=\(widthsMatch) expectedWidth=\(expectedWidth) "
        + "mostRowsInOneSync=\(String(describing: wide?.mostRowsBoundInOneSync)) "
        + "deferredSyncs=\((wide?.deferredSyncCount ?? 0) - (inMiddle?.deferredSyncCount ?? 0)) \(cellAccounting(wide).detail)"
    )
  }

  // MARK: - A deferred sync follows the list

  /// The sync left for the next turn binds what the list shows by then: the rows at the new offset
  /// after a scroll, the new rows after another snapshot, and nothing once the list is gone.
  /// Starts with the thin rows loaded and scrolled to the middle.
  private func runDeferredSyncRetargetChecks(contentView: NSView) async {
    let thinHeight = thinRowHeight(in: contentView)
    let thinRows = [(count: Self.thinRowCount, height: thinHeight)]

    // A snapshot that renders every row again, and a scroll away in the same turn.
    let boundBefore = listMetrics(in: contentView)?.rowsBoundCount ?? 0
    loadFixedRows(thinRows)
    let afterApply = listMetrics(in: contentView)
    let overscanAfterApply = hasOverscanCell(in: contentView)
    let farOffset = CGFloat(Double(Self.thinRowCount) * thinHeight * 0.85)
    scrollList(in: contentView, toY: farOffset)
    let scrolledSettled = await waitForListToSettle(in: contentView)
    let scrolled = listMetrics(in: contentView)
    let scrolledRows = listRowFrames(in: contentView)
    let firstRowAtOffset = Int(Double(farOffset) / thinHeight)
    let rowsBoundForScroll = (scrolled?.rowsBoundCount ?? Int.max) - boundBefore
    // The snapshot's own sync rendered 256 rows in view and no overscan row; after it, only rows
    // around the new offset were rendered.
    let scrolledOk = scrolledSettled
      && afterApply?.activeCellCount == Self.rowsPerSync
      && (afterApply?.blankVisibleRowCount ?? 0) > 0 && !overscanAfterApply
      && (scrolledRows.keys.min() ?? 0) > firstRowAtOffset - Self.thinRowsInView
      && rowsBoundForScroll <= Self.rowsPerSync + (scrolled?.activeCellCount ?? Int.max) + Self.cellBound
      && scrolled?.blankVisibleRowCount == 0
      && cellAccounting(scrolled).balanced

    // Another snapshot in the turn the rows loaded.
    let boundBeforeReplace = listMetrics(in: contentView)?.rowsBoundCount ?? 0
    loadFixedRows(thinRows)
    _ = evalJS("globalThis.__nitroListBridge.loadBulk(60); 'ok'")
    let replacedSettled = await waitForListToSettle(in: contentView)
    await sleepMs(100)
    let replaced = listMetrics(in: contentView)
    let rowsBoundForReplace = (replaced?.rowsBoundCount ?? Int.max) - boundBeforeReplace
    let replacedOk = replacedSettled && replaced?.totalItemCount == 60
      && (replaced?.activeCellCount ?? Int.max) <= Self.cellBound
      && rowsBoundForReplace <= Self.rowsPerSync + Self.cellBound
      && cellAccounting(replaced).balanced

    // The list unmounts in the turn the rows loaded, which cancels its deferred sync. Then the List
    // tab mounts a new one.
    let cancelledBefore = NitroListDiagnostics.cancelledDeferredSyncCount
    loadFixedRows(thinRows)
    _ = evalJS("globalThis.__nitroMountListBench(5); 'ok'")
    await sleepMs(200)
    _ = evalJS("globalThis.__nitroMountListBench(0); 'ok'")
    let remounted = await waitUntil {
      self.evalJS("String(globalThis.__nitroListBridge !== undefined && globalThis.__nitroListBridge.getItemCount())") == "60"
    }
    await sleepMs(150)
    let fresh = listMetrics(in: contentView)
    let cancelled = NitroListDiagnostics.cancelledDeferredSyncCount - cancelledBefore
    let removedOk = remounted && cancelled == 1 && fresh?.totalItemCount == 60 && fresh?.blankVisibleRowCount == 0
      && cellAccounting(fresh).balanced

    record(
      "listCollapsed.deferredSyncFollowsTheList",
      passed: scrolledOk && replacedOk && removedOk,
      detail: "scrolledAway: activeAfterSnapshot=\(String(describing: afterApply?.activeCellCount)) "
        + "blankAfterSnapshot=\(String(describing: afterApply?.blankVisibleRowCount)) overscanCellAfterSnapshot=\(overscanAfterApply) "
        + "rowsBound=\(rowsBoundForScroll) active=\(String(describing: scrolled?.activeCellCount)) rows=\(describeRows(scrolledRows)) "
        + "firstRowAtOffset=\(firstRowAtOffset) | newSnapshot: rowsBound=\(rowsBoundForReplace) "
        + "active=\(String(describing: replaced?.activeCellCount)) items=\(String(describing: replaced?.totalItemCount)) | "
        + "listRemoved: cancelledDeferredSyncs=\(cancelled) remounted=\(remounted) items=\(String(describing: fresh?.totalItemCount)) \(cellAccounting(fresh).detail)"
    )
  }

  // MARK: - Estimated item size

  /// The JS `List` checks its estimate before the native list sees it, so this calls a `ListView` directly.
  private func runEstimatedItemSizeChecks() {
    let script = """
      (() => {
        const ListView = globalThis.NitroModulesProxy.getHybridClass('renderer.ListView')
        const list = new ListView(queueMicrotask)
        const results = []
        for (const size of [NaN, Infinity, -Infinity, 0, -1]) {
          try {
            list.setEstimatedItemSize(size)
            results.push(`${size}: accepted`)
          } catch (error) {
            results.push(`${size}: ${error instanceof Error ? error.message : String(error)}`)
          }
        }
        try {
          list.setEstimatedItemSize(0.5)
          list.setEstimatedItemSize(undefined)
          results.push('valid: accepted')
        } catch (error) {
          results.push(`valid: ${error instanceof Error ? error.message : String(error)}`)
        }
        list.dispose()
        return results.join(' | ')
      })()
      """
    let result = evalJS(script) ?? "<no value>"
    let parts = result.components(separatedBy: " | ")
    let message = "List estimatedItemSize must be a positive, finite number."
    record(
      "listCollapsed.estimatedItemSizeValidated",
      passed: parts.count == 6 && parts.dropLast().allSatisfy { $0.contains(message) } && parts.last == "valid: accepted",
      detail: result
    )
  }
}
