import AppKit
import Foundation
@_spi(Testing) import NitroUIRenderer

/// A stack with a list on its first screen and a modal screen, mounted in place of the gallery.
extension SelfTestRunner {
  func runStackSheetFixtureChecks(window: NSWindow, contentView: NSView) async {
    guard await clickTab("Tab:Counter", in: window, contentView: contentView) else { return }
    await runStackStartsOnModalRouteCheck(window: window)
    await runListReflowWhileSheetOpensCheck(window: window)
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
    _ = evalJS("globalThis.__nitroMountStackSheetFixture('off'); 'ok'")
    _ = await waitUntil {
      window.contentView.map { self.findSelfSizingInput(in: $0, placeholder: "Reflow input") == nil } ?? true
    }
  }

  /// Whether the fixture had the action and ran it. A missing action is not a failure of `evalJS`.
  private func stackSheetRun(_ action: String) -> Bool {
    evalJS("globalThis.__nitroStackSheetFixture.run('\(action)')") == "ok"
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
    defer { _ = evalJS("globalThis.__nitroMountStackSheetFixture('off'); 'ok'") }
    let found = await waitFor { () -> SelfSizingInput? in
      guard let root = window.contentView else { return nil }
      return self.findSelfSizingInput(in: root, placeholder: "Reflow input")
    }
    guard let input = found, let viewport = input.host.enclosingScrollView else {
      record(name, passed: false, detail: "Missing the fixture's input row")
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
    let ran = stackSheetRun("clearInputAndOpenSheet")
    // No await before these readings. The handler's React update is committed by the time it returns, the sheet
    // opens inside that update, and the row shrinks while AppKit presents the sheet. If the row shrank in a later
    // turn of the run loop instead, the rest of this check would pass without the case it is for.
    let openedInsideTheUpdate = window.attachedSheet != nil
    let shrankInsideTheUpdate = input.host.frame.height < 60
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
      passed: ran && isTallEnough && rowsBefore == 0 && openedInsideTheUpdate && shrankInsideTheUpdate && sheetOpened
        && shrunkHeight < 60 && reported.isEmpty && missing.isEmpty && misplaced.isEmpty,
      detail: "ran=\(ran) inputHeight \(tallHeight)->\(shrunkHeight) rowsBefore=\(rowsBefore) sheet=\(sheetOpened) "
        + "insideTheUpdate(sheet=\(openedInsideTheUpdate) shrunk=\(shrankInsideTheUpdate)) "
        + "expectedRows=\(expectedRows) shown=\(rows.count) missing=\(missing.prefix(6)) misplaced=\(misplaced.prefix(6)) "
        + "errors=\(reported.prefix(2))"
    )

    _ = stackSheetRun("closeSheet")
    _ = await waitUntil { window.attachedSheet == nil }
  }
}
