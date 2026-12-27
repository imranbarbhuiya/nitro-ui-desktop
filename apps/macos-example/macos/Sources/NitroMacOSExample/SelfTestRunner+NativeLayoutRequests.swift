import AppKit
import Foundation
@_spi(Testing) import NitroUIRenderer

/// Inputs that take their height from their text, on the Inputs tab. No React update follows an edit to them, so
/// the input has to ask for the layout pass itself, and the pass has to run before the next frame is drawn.
extension SelfTestRunner {
  struct SelfSizingInput {
    let host: NSView
    let editor: NSTextView
  }

  private static let fourLines = "one\ntwo\nthree\nfour"

  func runNativeLayoutRequestChecks(window: NSWindow, contentView: NSView) async {
    guard await clickTab("Tab:Inputs", in: window, contentView: contentView) else { return }
    await runSelfSizingInputChecks(window: window, contentView: contentView)
    await runSelfSizingRowChecks(window: window, contentView: contentView)
  }

  func findSelfSizingInput(in contentView: NSView, placeholder: String) -> SelfSizingInput? {
    for field in allSubviews(in: contentView).compactMap({ $0 as? NSTextField })
    where field.stringValue == placeholder {
      guard let host = field.superview else { continue }
      let scrollView = host.subviews.compactMap { $0 as? NSScrollView }.first
      if let editor = scrollView?.documentView as? NSTextView {
        return SelfSizingInput(host: host, editor: editor)
      }
    }
    return nil
  }

  private func frameInWindow(_ view: NSView) -> NSRect {
    view.convert(view.bounds, to: nil)
  }

  /// The layout a display pass runs before it draws, run now.
  private func layOutLikeADisplayPass(_ window: NSWindow) {
    window.layoutIfNeeded()
  }

  private func runSelfSizingInputChecks(window: NSWindow, contentView: NSView) async {
    let found = await waitFor { self.findSelfSizingInput(in: contentView, placeholder: "Self-sizing") }
    guard let input = found,
          let label = findTextView(in: contentView, prefix: "Below the self-sizing input") else {
      record("textInput.selfSizing.found", passed: false, detail: "Missing the self-sizing input or the text below it")
      return
    }

    let heightBefore = frameInWindow(input.host).height
    let labelBefore = frameInWindow(label).minY
    input.editor.insertText(Self.fourLines, replacementRange: NSRange(location: NSNotFound, length: 0))
    // No await between the edit and the readings: nothing but the layout of this display pass may run.
    layOutLikeADisplayPass(window)
    let heightAfterTyping = frameInWindow(input.host).height
    let labelAfterTyping = frameInWindow(label).minY
    let typedGrowth = heightAfterTyping - heightBefore
    let labelShift = labelBefore - labelAfterTyping
    record(
      "textInput.selfSizing.typingLaysOutBeforeTheNextFrame",
      passed: typedGrowth > 30 && abs(labelShift - typedGrowth) < 0.5,
      detail: "height \(heightBefore)->\(heightAfterTyping), textBelowMovedBy=\(labelShift)"
    )

    let evaluated = evalJS("globalThis.__nitroSelfSizingInput.setText('1\\n2\\n3\\n4\\n5\\n6'); 'ok'")
    layOutLikeADisplayPass(window)
    let heightAfterSetText = frameInWindow(input.host).height
    let labelAfterSetText = frameInWindow(label).minY
    let setTextGrowth = heightAfterSetText - heightAfterTyping
    let setTextShift = labelAfterTyping - labelAfterSetText
    record(
      "textInput.selfSizing.setTextLaysOutBeforeTheNextFrame",
      passed: evaluated == "ok" && setTextGrowth > 15 && abs(setTextShift - setTextGrowth) < 0.5,
      detail: "eval=\(evaluated ?? "nil") height \(heightAfterTyping)->\(heightAfterSetText), textBelowMovedBy=\(setTextShift)"
    )

    // With no layout asked for, the pass still runs in the next turn of the run loop.
    _ = evalJS("globalThis.__nitroSelfSizingInput.setText(''); 'ok'")
    let shrank = await waitUntil { abs(self.frameInWindow(input.host).height - heightBefore) < 0.5 }
    record(
      "textInput.selfSizing.laysOutWithoutADisplayPass",
      passed: shrank,
      detail: "height=\(frameInWindow(input.host).height), expected \(heightBefore)"
    )

    await runAnimationFromLayoutCheck(window: window, input: input, heightBefore: heightBefore)
  }

  /// A layout effect of `useViewSize` starts an animation while the layout pass that resized the view still runs.
  private func runAnimationFromLayoutCheck(window: NSWindow, input: SelfSizingInput, heightBefore: CGFloat) async {
    _ = await waitUntil { NitroAnimationDiagnostics.activeAnimationCount == 0 }
    let animationsBefore = NitroAnimationDiagnostics.activeAnimationCount
    _ = evalJS("globalThis.__nitroSelfSizingInput.setFadesOnResize(true); 'ok'")
    input.editor.insertText(Self.fourLines, replacementRange: NSRange(location: NSNotFound, length: 0))
    layOutLikeADisplayPass(window)
    let animationsAfterPass = NitroAnimationDiagnostics.activeAnimationCount
    let height = Double(frameInWindow(input.host).height)
    let measured = evalJS("String(globalThis.__nitroSelfSizingInput.measuredHeight())").flatMap(Double.init)
    record(
      "viewSize.reportsTheSizeOfANativeLayoutPass",
      passed: height > Double(heightBefore) + 30 && measured.map { abs($0 - height) < 0.5 } == true,
      detail: "measured=\(measured.map { "\($0)" } ?? "nil") height=\(height)"
    )
    record(
      "viewSize.animationStartedByALayoutPassRuns",
      passed: animationsBefore == 0 && animationsAfterPass > 0,
      detail: "running animations \(animationsBefore)->\(animationsAfterPass)"
    )
    _ = evalJS("globalThis.__nitroSelfSizingInput.setFadesOnResize(false); globalThis.__nitroSelfSizingInput.setText(''); 'ok'")
    _ = await waitUntil {
      abs(self.frameInWindow(input.host).height - heightBefore) < 0.5 && NitroAnimationDiagnostics.activeAnimationCount == 0
    }
  }

  /// A row of a list is as tall as the input in it, and the row below follows in the same display pass.
  private func runSelfSizingRowChecks(window: NSWindow, contentView: NSView) async {
    let found = await waitFor { self.findSelfSizingInput(in: contentView, placeholder: "Self-sizing row") }
    guard let input = found,
          let rowBelow = findTextView(in: contentView, prefix: "Row below the self-sizing row") else {
      record("list.selfSizingRow.found", passed: false, detail: "Missing the self-sizing row or the row below it")
      return
    }

    let heightBefore = frameInWindow(input.host).height
    let rowBelowBefore = frameInWindow(rowBelow).minY
    input.editor.insertText(Self.fourLines, replacementRange: NSRange(location: NSNotFound, length: 0))
    layOutLikeADisplayPass(window)
    let heightAfter = frameInWindow(input.host).height
    let rowBelowAfter = frameInWindow(rowBelow).minY
    let growth = heightAfter - heightBefore
    let shift = rowBelowBefore - rowBelowAfter
    record(
      "list.selfSizingRow.rowBelowMovesInTheSamePass",
      passed: growth > 30 && abs(shift - growth) < 0.5,
      detail: "inputHeight \(heightBefore)->\(heightAfter), rowBelowMovedBy=\(shift)"
    )

    input.editor.string = ""
    input.editor.didChangeText()
    _ = await waitUntil { abs(self.frameInWindow(input.host).height - heightBefore) < 0.5 }

    // Anchored to the input's row, at the top: the row grows and the list has no reason to scroll. The row below
    // moves all the same.
    _ = evalJS("globalThis.__nitroSelfSizingInput.setRowAnchored(true); 'ok'")
    // An unanchored list passes the rest of this check too, so the anchor has to be there first.
    let isAnchored = await waitUntil { self.evalJS("String(globalThis.__nitroSelfSizingInput.isRowAnchored())") == "true" }
    let anchoredRowBelowBefore = frameInWindow(rowBelow).minY
    input.editor.insertText(Self.fourLines, replacementRange: NSRange(location: NSNotFound, length: 0))
    layOutLikeADisplayPass(window)
    let anchoredGrowth = frameInWindow(input.host).height - heightBefore
    let anchoredShift = anchoredRowBelowBefore - frameInWindow(rowBelow).minY
    await sleepMs(300)
    let anchoredShiftLater = anchoredRowBelowBefore - frameInWindow(rowBelow).minY
    record(
      "list.selfSizingRow.rowBelowMovesInAnAnchoredList",
      passed: isAnchored && anchoredGrowth > 30 && abs(anchoredShift - anchoredGrowth) < 0.5
        && abs(anchoredShiftLater - anchoredGrowth) < 0.5,
      detail: "anchored=\(isAnchored) inputGrewBy=\(anchoredGrowth) rowBelowMovedBy=\(anchoredShift), later=\(anchoredShiftLater)"
    )

    input.editor.string = ""
    input.editor.didChangeText()
    _ = await waitUntil { abs(self.frameInWindow(input.host).height - heightBefore) < 0.5 }
    _ = evalJS("globalThis.__nitroSelfSizingInput.setRowAnchored(false); 'ok'")
    _ = await waitUntil { self.evalJS("String(globalThis.__nitroSelfSizingInput.isRowAnchored())") == "false" }
  }
}
