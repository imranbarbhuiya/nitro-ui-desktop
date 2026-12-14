import AppKit
import Foundation
@_spi(Testing) import NitroUIRenderer

/// A stack with a list on its first screen and a modal screen, mounted in place of the gallery.
extension SelfTestRunner {
  func runStackSheetFixtureChecks(window: NSWindow, contentView: NSView) async {
    guard await clickTab("Tab:Counter", in: window, contentView: contentView) else { return }
    await runStackStartsOnModalRouteCheck(window: window)
    await runListReflowWhileSheetOpensCheck(window: window)
    await runRowOpensSheetWhileListSyncsCheck(window: window)
    await runAnchoredAtEndChecks(window: window)
  }

  /// A stack whose first state already holds a modal route, as after a deep link, opens that screen as a sheet.
  private func runStackStartsOnModalRouteCheck(window: NSWindow) async {
    _ = evalJS("globalThis.__nitroMountStackSheetFixture('sheet'); 'ok'")
    let sheetOpened = await waitUntil { window.attachedSheet != nil }
    let sheet = window.attachedSheet
    let showsSheetScreen = await waitUntil {
      guard let content = sheet?.contentView else { return false }
      return self.findText(in: content, prefix: "Reflow sheet") != nil
    }
    // The first screen is under the sheet, in the window.
    let showsHomeBelow = await waitUntil {
      window.contentView.map { self.findSelfSizingInput(in: $0, placeholder: "Reflow input") != nil } ?? false
    }
    // The first screen registers the action in an effect.
    let closed = await waitUntil { self.stackSheetRun("closeSheet") }
    let sheetClosed = await waitUntil { window.attachedSheet == nil }
    record(
      "navFix.stackStartsOnModalRoute",
      passed: sheetOpened && showsSheetScreen && showsHomeBelow && closed && sheetClosed,
      detail: "sheetOpened=\(sheetOpened) sheetScreen=\(showsSheetScreen) homeBelow=\(showsHomeBelow) closed=\(closed && sheetClosed)"
    )
    await unmountStackSheetFixture(window: window)
  }

  /// Back to the gallery, and waits until the fixture's views are gone: the next check looks for them by their text.
  private func unmountStackSheetFixture(window: NSWindow) async {
    _ = evalJS("globalThis.__nitroMountStackSheetFixture('off'); 'ok'")
    _ = await waitUntil {
      window.contentView.map { self.findSelfSizingInput(in: $0, placeholder: "Reflow input") == nil } ?? true
    }
  }

  /// Whether the fixture had the action and ran it. A missing action is not a failure of `evalJS`.
  private func stackSheetRun(_ action: String) -> Bool {
    evalJS("globalThis.__nitroStackSheetFixture.run('\(action)')") == "ok"
  }

  /// The fixture's list is the only one in the window. Read without a layout pass, which the checks must not add.
  private func reflowListMetrics(in window: NSWindow) -> NitroListMetrics? {
    window.contentView.flatMap { NitroListDiagnostics.inspect(in: $0).first }
  }

  /// The frame in the window of the list row that shows `text`.
  private func reflowRowFrame(showing text: String, in window: NSWindow) -> NSRect? {
    guard let root = window.contentView else { return nil }
    for view in allSubviews(in: root) where !view.isHiddenOrHasHiddenAncestor {
      guard view.accessibilityRole() == .staticText, view.accessibilityValue() as? String == text else { continue }
      var current: NSView? = view
      while let candidate = current {
        if NitroListDiagnostics.rowIndex(of: candidate) != nil { return candidate.convert(candidate.bounds, to: nil) }
        current = candidate.superview
      }
    }
    return nil
  }

  /// The label rows of the fixture's list that are shown, by row number, with their frames in the window.
  private func shownReflowRows(in window: NSWindow) -> [Int: NSRect] {
    guard let root = window.contentView else { return [:] }
    var rows: [Int: NSRect] = [:]
    for view in allSubviews(in: root) where !view.isHiddenOrHasHiddenAncestor {
      guard view.accessibilityRole() == .staticText,
            let value = view.accessibilityValue() as? String,
            value.hasPrefix("Reflow row "),
            let number = Int(value.dropFirst("Reflow row ".count)) else { continue }
      rows[number] = view.convert(view.bounds, to: nil)
    }
    return rows
  }

  /// A handler empties a self-sizing input in a list row and opens a sheet. AppKit lays the window out while it
  /// presents the sheet, which is inside the React update, and the row shrinks there. The rows that come into view
  /// can't be rendered inside that update: they are rendered right after it, each with its own content.
  private func runListReflowWhileSheetOpensCheck(window: NSWindow) async {
    let name = "list.selfSizingRow.reflowWhileSheetOpens"
    _ = evalJS("globalThis.__nitroMountStackSheetFixture('home'); 'ok'")
    let found = await waitFor { () -> SelfSizingInput? in
      guard let root = window.contentView else { return nil }
      return self.findSelfSizingInput(in: root, placeholder: "Reflow input")
    }
    guard let input = found, let viewport = input.host.enclosingScrollView else {
      record(name, passed: false, detail: "Missing the fixture's input row")
      await unmountStackSheetFixture(window: window)
      return
    }
    // The input is taller than the list, so no row below it has a cell yet.
    let tallHeight = input.host.frame.height
    let rowsBefore = shownReflowRows(in: window).count
    let isTallEnough = tallHeight > viewport.frame.height + 150

    var reported: [String] = []
    let previousObserver = UIErrorHandler.observer
    UIErrorHandler.observer = { error in
      reported.append(String(describing: error))
      previousObserver?(error)
    }
    let deferredSyncsBefore = reflowListMetrics(in: window)?.deferredSyncCount ?? Int.max
    let ran = stackSheetRun("clearInputAndOpenSheet")
    // No await before these readings. The handler's React update is committed by the time it returns, the sheet
    // opens inside that update, and the row shrinks while AppKit presents the sheet. If the row shrank in a later
    // turn of the run loop instead, the rest of this check would pass without the case it is for.
    let openedInsideTheUpdate = window.attachedSheet != nil
    let shrankInsideTheUpdate = input.host.frame.height < 60
    // The update also lays every row out at its end, which would shrink the row by now with no layout from AppKit.
    // Only the layout request leaves the new rows to a deferred sync, and it has scheduled that sync by now.
    let deferredInsideTheUpdate = (reflowListMetrics(in: window)?.deferredSyncCount ?? 0) > deferredSyncsBefore
    let sheetOpened = await waitUntil { window.attachedSheet != nil }
    // The rows that fit the list now, whole.
    let shrunkHeight = input.host.frame.height
    let expectedRows = max(1, Int((viewport.frame.height - shrunkHeight) / 24) - 1)
    _ = await waitUntil { self.shownReflowRows(in: window).count >= expectedRows }
    await sleepMs(100)
    UIErrorHandler.observer = previousObserver

    let rows = shownReflowRows(in: window)
    var missing: [Int] = []
    var misplaced: [Int] = []
    let inputBottom = input.host.convert(input.host.bounds, to: nil).minY
    for number in 1 ... expectedRows {
      guard let frame = rows[number] else {
        missing.append(number)
        continue
      }
      // Row `number` is the 24-point row that many rows below the input.
      let rowTop = inputBottom - CGFloat(number - 1) * 24
      if frame.midY > rowTop || frame.midY < rowTop - 24 { misplaced.append(number) }
    }
    record(
      name,
      passed: ran && isTallEnough && rowsBefore == 0 && openedInsideTheUpdate && shrankInsideTheUpdate
        && deferredInsideTheUpdate && sheetOpened && shrunkHeight < 60 && reported.isEmpty && missing.isEmpty
        && misplaced.isEmpty,
      detail: "ran=\(ran) inputHeight \(tallHeight)->\(shrunkHeight) rowsBefore=\(rowsBefore) sheet=\(sheetOpened) "
        + "insideTheUpdate(sheet=\(openedInsideTheUpdate) shrunk=\(shrankInsideTheUpdate) "
        + "deferredSync=\(deferredInsideTheUpdate)) "
        + "expectedRows=\(expectedRows) shown=\(rows.count) missing=\(missing.prefix(6)) misplaced=\(misplaced.prefix(6)) "
        + "errors=\(reported.prefix(2))"
    )

    _ = stackSheetRun("closeSheet")
    _ = await waitUntil { window.attachedSheet == nil }
    await unmountStackSheetFixture(window: window)
  }

  /// A scroll brings a row into view, and that row empties a self-sizing input in another row and opens a sheet
  /// from its own mount. The window is laid out while the list is still rendering the rows of that scroll, and the
  /// input's row shrinks in that layout. The list can't move its rows there, so it moves them, and renders the ones
  /// that the shrunk row brings into view, on the next turn of the run loop.
  private func runRowOpensSheetWhileListSyncsCheck(window: NSWindow) async {
    let name = "list.selfSizingRow.reflowWhileRowOpensSheet"
    let presenterRow = 8
    _ = evalJS("globalThis.__nitroMountStackSheetFixture('rowOpensSheet'); 'ok'")
    let found = await waitFor { () -> SelfSizingInput? in
      guard let root = window.contentView else { return nil }
      return self.findSelfSizingInput(in: root, placeholder: "Reflow input")
    }
    guard let root = window.contentView, let input = found, let viewport = input.host.enclosingScrollView else {
      record(name, passed: false, detail: "Missing the fixture's input row")
      await unmountStackSheetFixture(window: window)
      return
    }
    _ = await waitUntil { !self.shownReflowRows(in: window).isEmpty }
    let addedRows = stackSheetRun("addRowsBelow")
    _ = await waitUntil { NitroListDiagnostics.inspect(in: root).first?.totalItemCount == 81 }
    await sleepMs(100)
    // The row that opens the sheet has no cell yet. The scroll below gives it one.
    let tallHeight = input.host.frame.height
    let rowsBefore = shownReflowRows(in: window)
    let startsWithoutPresenterRow = addedRows && !rowsBefore.isEmpty && rowsBefore[presenterRow] == nil

    var reported: [String] = []
    let previousObserver = UIErrorHandler.observer
    UIErrorHandler.observer = { error in
      reported.append(String(describing: error))
      previousObserver?(error)
    }
    let postponedBefore = reflowListMetrics(in: window)?.postponedRepositionCount ?? Int.max
    let ran = stackSheetRun("clearInputAndOpenSheetWhenRowMounts")
    NitroListDiagnostics.scrollList(at: 0, in: root, to: CGPoint(x: 0, y: 150))
    // Both happened inside the scroll, so inside the list's sync.
    let openedInsideTheScroll = window.attachedSheet != nil
    let shrankInsideTheScroll = input.host.frame.height < 60
    // The row's own React update also lays every row out at its end. Only the layout request finds the list inside
    // its sync and puts the move off.
    let postponedInsideTheScroll = (reflowListMetrics(in: window)?.postponedRepositionCount ?? 0) > postponedBefore
    let sheetOpened = await waitUntil { window.attachedSheet != nil }
    let shrunkHeight = input.host.frame.height

    // The rows whose 24 points are whole inside the list now.
    let viewportFrame = viewport.convert(viewport.bounds, to: nil)
    func expectedRows() -> [Int] {
      let inputBottom = input.host.convert(input.host.bounds, to: nil).minY
      return (1 ... 80).filter { number in
        let rowTop = inputBottom - CGFloat(number - 1) * 24
        return rowTop <= viewportFrame.maxY && rowTop - 24 >= viewportFrame.minY
      }
    }
    _ = await waitUntil(attempts: 40) {
      let rows = self.shownReflowRows(in: window)
      return expectedRows().allSatisfy { rows[$0] != nil }
    }
    await sleepMs(100)
    UIErrorHandler.observer = previousObserver

    let rows = shownReflowRows(in: window)
    let expected = expectedRows()
    var missing: [Int] = []
    var misplaced: [Int] = []
    let inputBottom = input.host.convert(input.host.bounds, to: nil).minY
    for number in expected {
      guard let frame = rows[number] else {
        missing.append(number)
        continue
      }
      let rowTop = inputBottom - CGFloat(number - 1) * 24
      if frame.midY > rowTop || frame.midY < rowTop - 24 { misplaced.append(number) }
    }
    record(
      name,
      passed: ran && startsWithoutPresenterRow && openedInsideTheScroll && shrankInsideTheScroll
        && postponedInsideTheScroll && sheetOpened && expected.count > 10 && reported.isEmpty && missing.isEmpty
        && misplaced.isEmpty,
      detail: "ran=\(ran) inputHeight \(tallHeight)->\(shrunkHeight) rowsBefore=\(rowsBefore.keys.sorted().last ?? 0) "
        + "insideTheScroll(sheet=\(openedInsideTheScroll) shrunk=\(shrankInsideTheScroll) "
        + "postponed=\(postponedInsideTheScroll)) sheet=\(sheetOpened) "
        + "expectedRows=\(expected.first ?? 0)...\(expected.last ?? 0) shown=\(rows.count) missing=\(missing.prefix(12)) "
        + "misplaced=\(misplaced.prefix(6)) errors=\(reported.prefix(2))"
    )

    _ = stackSheetRun("closeSheet")
    _ = await waitUntil { window.attachedSheet == nil }
    await unmountStackSheetFixture(window: window)
  }

  private func isAtEnd(_ metrics: NitroListMetrics?) -> Bool {
    guard let metrics else { return false }
    return metrics.scrollOffset.y > 100 && abs(metrics.scrollOffset.y - metrics.maxScrollOffset.y) < 1
  }

  /// A list anchored to its last row, with a row that grows above the input's row and the last row.
  private func runAnchoredAtEndChecks(window: NSWindow) async {
    let growName = "list.anchoredAtEnd.rowGrowsInAReactUpdate"
    let lastRow = "Reflow row 41"
    _ = evalJS("globalThis.__nitroMountStackSheetFixture('anchoredAtEnd'); 'ok'")
    let found = await waitFor { () -> SelfSizingInput? in
      guard let root = window.contentView else { return nil }
      return self.findSelfSizingInput(in: root, placeholder: "Reflow input")
    }
    guard let input = found else {
      record(growName, passed: false, detail: "Missing the fixture's input row")
      await unmountStackSheetFixture(window: window)
      return
    }
    // Anchored: scrolled to its end, with the last row there.
    let startsAtEnd = await waitUntil {
      self.isAtEnd(self.reflowListMetrics(in: window)) && self.reflowRowFrame(showing: lastRow, in: window) != nil
    }
    await sleepMs(150)
    await runRowGrowsInAnchoredListCheck(name: growName, window: window, input: input, startsAtEnd: startsAtEnd)
    await runScrollHandlerOpensSheetCheck(window: window, input: input)
    await unmountStackSheetFixture(window: window)
  }

  /// A React update makes a row taller. The rows after it, down to the anchored last row, stay where they are, the
  /// rows before it move up by what it grew, and the list renders no row for that.
  private func runRowGrowsInAnchoredListCheck(name: String, window: NSWindow, input: SelfSizingInput, startsAtEnd: Bool) async {
    let growth: CGFloat = 40
    let before = reflowListMetrics(in: window)
    let lastBefore = reflowRowFrame(showing: "Reflow row 41", in: window)
    let inputBefore = input.host.convert(input.host.bounds, to: nil)
    let growerBefore = reflowRowFrame(showing: "Reflow grower", in: window)
    let aboveBefore = reflowRowFrame(showing: "Reflow row 40", in: window)

    let ran = stackSheetRun("growRow")
    let offsetBefore = before?.scrollOffset.y ?? 0
    let scrolled = await waitUntil {
      abs((self.reflowListMetrics(in: window)?.scrollOffset.y ?? 0) - (offsetBefore + growth)) < 1
    }
    await sleepMs(100)

    let after = reflowListMetrics(in: window)
    let lastAfter = reflowRowFrame(showing: "Reflow row 41", in: window)
    let inputAfter = input.host.convert(input.host.bounds, to: nil)
    let growerAfter = reflowRowFrame(showing: "Reflow grower", in: window)
    let aboveAfter = reflowRowFrame(showing: "Reflow row 40", in: window)
    guard let before, let after, let lastBefore, let lastAfter, let growerBefore, let growerAfter,
          let aboveBefore, let aboveAfter else {
      record(name, passed: false, detail: "ran=\(ran) startsAtEnd=\(startsAtEnd) scrolled=\(scrolled), and a row or the list is missing")
      return
    }
    // Window coordinates grow upwards.
    let endMovedBy = lastAfter.minY - lastBefore.minY
    let inputMovedBy = inputAfter.minY - inputBefore.minY
    let growerGrewBy = growerAfter.height - growerBefore.height
    let growerBottomMovedBy = growerAfter.minY - growerBefore.minY
    let rowAboveMovedUpBy = aboveAfter.minY - aboveBefore.minY
    let rowsRendered = after.rowsBoundCount - before.rowsBoundCount
    record(
      name,
      passed: ran && startsAtEnd && scrolled && isAtEnd(after) && abs(endMovedBy) < 0.5 && abs(inputMovedBy) < 0.5
        && abs(growerGrewBy - growth) < 0.5 && abs(growerBottomMovedBy) < 0.5 && abs(rowAboveMovedUpBy - growth) < 0.5
        && rowsRendered == 0 && after.blankVisibleRowCount == 0,
      detail: "ran=\(ran) startsAtEnd=\(startsAtEnd) offset \(before.scrollOffset.y)->\(after.scrollOffset.y) "
        + "max=\(after.maxScrollOffset.y) endMovedBy=\(endMovedBy) inputMovedBy=\(inputMovedBy) "
        + "rowGrewBy=\(growerGrewBy) itsBottomMovedBy=\(growerBottomMovedBy) rowAboveMovedUpBy=\(rowAboveMovedUpBy) "
        + "rowsRendered=\(rowsRendered) blank=\(after.blankVisibleRowCount)"
    )
  }

  /// The row grows again, and the list scrolls to keep its last row in place. Its scroll handler empties the input
  /// and opens a sheet. The input's row shrinks while AppKit presents the sheet, which is inside the handler's React
  /// update and inside the list's scroll. The rows that come into view above are rendered after that update.
  private func runScrollHandlerOpensSheetCheck(window: NSWindow, input: SelfSizingInput) async {
    let name = "list.selfSizingRow.reflowWhileScrollHandlerOpensSheet"
    guard let viewport = input.host.enclosingScrollView else {
      record(name, passed: false, detail: "Missing the fixture's list")
      return
    }
    let tallHeight = input.host.frame.height
    let offsetBefore = reflowListMetrics(in: window)?.scrollOffset.y ?? 0
    let postponedBefore = reflowListMetrics(in: window)?.postponedRepositionCount ?? Int.max
    var reported: [String] = []
    let previousObserver = UIErrorHandler.observer
    UIErrorHandler.observer = { error in
      reported.append(String(describing: error))
      previousObserver?(error)
    }
    let armed = stackSheetRun("clearInputAndOpenSheetOnNextScroll")
    let ran = stackSheetRun("growRow")
    let sheetOpened = await waitUntil { window.attachedSheet != nil }
    // The list is at its end again, 300 points further up now that the input's row is one line tall.
    let settled = await waitUntil {
      let metrics = self.reflowListMetrics(in: window)
      return self.isAtEnd(metrics) && (metrics?.scrollOffset.y ?? .infinity) < offsetBefore - 200
    }
    await sleepMs(150)
    UIErrorHandler.observer = previousObserver

    let metrics = reflowListMetrics(in: window)
    // The move was put off, which only happens when the row shrank inside the list's scroll.
    let postponed = (metrics?.postponedRepositionCount ?? 0) > postponedBefore
    let shrunkHeight = input.host.frame.height
    // Rows 40, 39, ... are stacked upwards from the top of the row that grew. The ones that are whole inside the
    // list have to be shown, each in its place.
    let viewportFrame = viewport.convert(viewport.bounds, to: nil)
    let rows = shownReflowRows(in: window)
    var expected: [Int] = []
    var missing: [Int] = []
    var misplaced: [Int] = []
    if let growerTop = reflowRowFrame(showing: "Reflow grower", in: window)?.maxY {
      for number in stride(from: 40, through: 1, by: -1) {
        let rowBottom = growerTop + CGFloat(40 - number) * 24
        guard rowBottom + 24 <= viewportFrame.maxY else { break }
        expected.append(number)
        guard let frame = rows[number] else {
          missing.append(number)
          continue
        }
        if frame.midY < rowBottom || frame.midY > rowBottom + 24 { misplaced.append(number) }
      }
    }
    record(
      name,
      passed: armed && ran && sheetOpened && settled && postponed && tallHeight > 300 && shrunkHeight < 60
        && expected.count >= 8 && reported.isEmpty && missing.isEmpty && misplaced.isEmpty
        && metrics?.blankVisibleRowCount == 0,
      detail: "armed=\(armed) ran=\(ran) inputHeight \(tallHeight)->\(shrunkHeight) sheet=\(sheetOpened) "
        + "offset \(offsetBefore)->\(metrics?.scrollOffset.y ?? -1) atEnd=\(settled) postponed=\(postponed) "
        + "expectedRows=\(expected.last ?? 0)...\(expected.first ?? 0) shown=\(rows.count) missing=\(missing.prefix(12)) "
        + "misplaced=\(misplaced.prefix(6)) blank=\(metrics?.blankVisibleRowCount ?? -1) errors=\(reported.prefix(2))"
    )

    _ = stackSheetRun("closeSheet")
    _ = await waitUntil { window.attachedSheet == nil }
  }
}
