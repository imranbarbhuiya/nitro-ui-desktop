import AppKit
import Carbon.HIToolbox
import Foundation
import NitroDesktop

extension SelfTestRunner {
  /// Desktop API regression checks. Runs after the first runtime reload, on the reloaded runtime.
  func runDesktopApiFixChecks() async {
    // The reloaded app installs the bridge from an effect after its first render.
    var bridgeReady = false
    for _ in 0 ..< 100 where !bridgeReady {
      bridgeReady = evalJS("String(globalThis.__nitroDesktopApiFixBridge !== undefined)") == "true"
      if !bridgeReady {
        await sleepMs(50)
      }
    }
    guard bridgeReady else {
      record("desktopApi.bridge", passed: false, detail: "desktop API fixture bridge not installed after reload")
      return
    }
    await runUncontrolledToolbarSearchCheck()
    await runControlledTextEditingCheck()
    await runSourceListChecks()
    await runToolbarChromeCheck()
    await runWindowStylesCheck()
    runWindowGeometryCheck()
    runCloseListenerOrderCheck()
    runOpenWindowCountCheck()
    await runSheetsEndOnCloseCheck()
    runNamedPasteboardCheck()
    runAcceleratorCheck()
    runMenuUpdateCheck()
    runMenuShortcutCheck()
    runForeignHotKeyCheck()
    await runPopUpSelectionCheck()
    await runOpenEventsBeforeListenerCheck()
    await runNonFiniteNumbersCheck()
    await runShellRejectionCheck()
    await runControlFixChecks()
    // Reloads the runtime again, so it runs last.
    await runSecondReloadCleanupCheck()
  }

  private func apiFixBridge(_ call: String) -> String? {
    return evalJS("globalThis.__nitroDesktopApiFixBridge.\(call)")
  }

  private func apiFixJSON(_ call: String) -> Any? {
    guard let raw = apiFixBridge(call), let data = raw.data(using: .utf8) else { return nil }
    return try? JSONSerialization.jsonObject(with: data)
  }

  private func waitForWindow(titled title: String) async -> NSWindow? {
    return await waitFor { NSApp.windows.first { $0.title == title && $0.isVisible } }
  }

  /// A toolbar search item without `searchValue` keeps what the user types, across re-renders.
  private func runUncontrolledToolbarSearchCheck() async {
    let name = "desktopApi.toolbar.uncontrolledSearchKeepsText"
    _ = apiFixBridge("openUncontrolledToolbarWindow()")
    guard let window = await waitForWindow(titled: "Uncontrolled Toolbar"),
          let searchItem = await waitFor({ window.toolbar?.items.compactMap { $0 as? NSSearchToolbarItem }.first }) else {
      record(name, passed: false, detail: "toolbar window or search item missing")
      _ = apiFixBridge("closeUncontrolledToolbarWindow()")
      return
    }

    let field = searchItem.searchField
    field.stringValue = "abc"
    NotificationCenter.default.post(name: NSControl.textDidChangeNotification, object: field)
    let keptAfterTyping = field.stringValue == "abc"

    _ = apiFixBridge("rerenderUncontrolledToolbar()")
    await sleepMs(120)
    let rerendered = window.subtitle == "Renders: 1"
    let keptAfterRerender = field.stringValue == "abc"
    let events = apiFixJSON("getToolbarSearchEvents()") as? [String] ?? []

    record(
      name,
      passed: keptAfterTyping && rerendered && keptAfterRerender && events == ["abc"],
      detail: "afterTyping=\(keptAfterTyping) rerendered=\(rerendered) afterRerender=\(keptAfterRerender) value='\(field.stringValue)' events=\(events)"
    )
    _ = apiFixBridge("closeUncontrolledToolbarWindow()")
    await sleepMs(60)
  }

  /// Controlled text fields, one check per scenario of the rule in `ControlledTextState`: caret
  /// and typeahead, slow renders, fast programmatic values, rejected edits, transformed values,
  /// input-method composition, unrelated re-renders, switching control mode and the clear button.
  private func runControlledTextEditingCheck() async {
    _ = apiFixBridge("openControlledTextWindow()")
    guard let window = await waitForWindow(titled: "Controlled Text"),
          let contentView = window.contentView,
          let field = await waitFor({ self.allSubviews(of: contentView).compactMap { $0 as? NSSearchField }.first }),
          let combo = await waitFor({ self.allSubviews(of: contentView).compactMap { $0 as? NSComboBox }.first }),
          let toolbarField = await waitFor({ window.toolbar?.items.compactMap { ($0 as? NSSearchToolbarItem)?.searchField }.first }) else {
      record("desktopApi.controls.controlledTextKeepsCaret", passed: false, detail: "fixture window missing")
      _ = apiFixBridge("closeControlledTextWindow()")
      return
    }
    let text = ControlledTextHarness(runner: self, window: window)

    // Caret: mid-string typing keeps the caret, including in a typeahead combo box whose items
    // change (and are applied before its value) on every accepted keystroke.
    var caretResults: [String] = []
    for (name, target) in [("field", field as NSTextField), ("toolbar", toolbarField), ("combo", combo)] {
      let result = await text.typeMidString(into: target, jsKey: name)
      caretResults.append("\(name)=\(result.text)@\(result.caret)")
      text.endEditing()
    }
    record(
      "desktopApi.controls.controlledTextKeepsCaret",
      passed: caretResults == ["field=aXbc@2", "toolbar=aXbc@2", "combo=aXbc@2"],
      detail: "\(caretResults)"
    )

    // Slow render: two edits before React commits, then a render that blocks the main thread.
    await text.setFieldValue("")
    _ = apiFixBridge("setControlledTextMode('accept', 300)")
    var slow = ("", -1, "", -1)
    if let editor = text.editor(of: field) {
      editor.insertText("a", replacementRange: editor.selectedRange())
      editor.insertText("b", replacementRange: editor.selectedRange())
      await text.waitForJS("field", "ab")
      let afterTwo = (field.stringValue, editor.selectedRange().location)
      editor.insertText("c", replacementRange: editor.selectedRange())
      await text.waitForJS("field", "abc")
      slow = (afterTwo.0, afterTwo.1, field.stringValue, editor.selectedRange().location)
    }
    _ = apiFixBridge("setControlledTextMode('accept', 0)")
    record(
      "desktopApi.controls.controlledTextSlowRender",
      passed: slow == ("ab", 2, "abc", 3),
      detail: "\(slow)"
    )

    // Fast programmatic value: right after the user undoes a rejected edit, JS sets that text.
    _ = apiFixBridge("setControlledTextMode('reject', 0)")
    var programmatic = ""
    if let editor = text.editor(of: field) {
      editor.insertText("!", replacementRange: NSRange(location: field.stringValue.utf16.count, length: 0))
      editor.insertText("", replacementRange: NSRange(location: field.stringValue.utf16.count - 1, length: 1))
      _ = apiFixBridge("setControlledField('abc!')")
      await text.waitForJS("field", "abc!")
      programmatic = field.stringValue
    }
    record(
      "desktopApi.controls.controlledTextProgrammaticValue",
      passed: programmatic == "abc!",
      detail: "fieldWhileEditing='\(programmatic)'"
    )

    // Rejected edit: visible while editing, reverted to the JS value when editing ends.
    var whileEditing = ""
    if let editor = text.editor(of: field) {
      editor.insertText("?", replacementRange: NSRange(location: field.stringValue.utf16.count, length: 0))
      await sleepMs(80)
      whileEditing = field.stringValue
    }
    text.endEditing()
    await sleepMs(60)
    record(
      "desktopApi.controls.controlledTextRevertsRejectedEdit",
      passed: whileEditing == "abc!?" && field.stringValue == "abc!",
      detail: "whileEditing='\(whileEditing)' afterEditing='\(field.stringValue)'"
    )

    // Transformed value: JS answers with different text, which is written while editing.
    _ = apiFixBridge("setControlledTextMode('upper', 0)")
    var transformed = ""
    if let editor = text.editor(of: field) {
      editor.insertText("q", replacementRange: NSRange(location: field.stringValue.utf16.count, length: 0))
      await text.waitForJS("field", "ABC!Q")
      transformed = field.stringValue
    }
    text.endEditing()
    record(
      "desktopApi.controls.controlledTextTransform",
      passed: transformed == "ABC!Q",
      detail: "field='\(transformed)'"
    )

    // Composition: marked text is not sent; committing it sends the result; a JS value set during
    // composition is held and replaces the composed text when composition ends.
    _ = apiFixBridge("setControlledTextMode('accept', 0)")
    await text.setFieldValue("ab")
    var composition: [String: String] = [:]
    if let editor = text.editor(of: field) {
      let end = { NSRange(location: field.stringValue.utf16.count, length: 0) }
      let eventsBefore = text.fieldEvents().count
      editor.setMarkedText("k", selectedRange: NSRange(location: 1, length: 0), replacementRange: end())
      await sleepMs(80)
      composition["markedNotSent"] = String(text.fieldEvents().count == eventsBefore && editor.hasMarkedText())
      editor.insertText("k", replacementRange: editor.markedRange())
      await text.waitForJS("field", "abk")
      composition["committed"] = field.stringValue
      editor.setMarkedText("z", selectedRange: NSRange(location: 1, length: 0), replacementRange: end())
      _ = apiFixBridge("setControlledField('RESET')")
      await text.waitForJS("field", "RESET")
      composition["heldDuringComposition"] = String(editor.hasMarkedText() && field.stringValue == "abkz")
      editor.insertText("z", replacementRange: editor.markedRange())
      await sleepMs(80)
      composition["afterComposition"] = field.stringValue
      composition["composedTextSent"] = String(text.fieldEvents().contains("abkz"))
    }
    text.endEditing()
    record(
      "desktopApi.controls.controlledTextComposition",
      passed: composition == [
        "markedNotSent": "true", "committed": "abk", "heldDuringComposition": "true",
        "afterComposition": "RESET", "composedTextSent": "false",
      ],
      detail: "\(composition)"
    )

    // Unrelated re-render with a new items array leaves the toolbar text being typed alone.
    _ = apiFixBridge("setControlledTextMode('reject', 0)")
    var toolbarAfterRerender = ""
    if let editor = text.editor(of: toolbarField) {
      editor.insertText("!", replacementRange: NSRange(location: toolbarField.stringValue.utf16.count, length: 0))
      let subtitleBefore = window.subtitle
      _ = apiFixBridge("rerenderControlledText()")
      _ = await waitFor { window.subtitle != subtitleBefore ? true : nil }
      toolbarAfterRerender = toolbarField.stringValue
    }
    text.endEditing()
    record(
      "desktopApi.toolbar.searchKeepsTypingAcrossRerenders",
      passed: toolbarAfterRerender == "aXbc!",
      detail: "text='\(toolbarAfterRerender)' subtitle='\(window.subtitle)'"
    )

    // Controlled -> uncontrolled keeps typed text; uncontrolled -> controlled shows the value.
    _ = apiFixBridge("setControlledTextMode('accept', 0)")
    _ = apiFixBridge("setControlledToolbar('', false)")
    await sleepMs(80)
    var modeSwitch = ("", "")
    if let editor = text.editor(of: toolbarField) {
      editor.insertText("free", replacementRange: NSRange(location: toolbarField.stringValue.utf16.count, length: 0))
      await sleepMs(80)
      let uncontrolled = toolbarField.stringValue
      _ = apiFixBridge("setControlledToolbar('x', true)")
      _ = await waitFor { toolbarField.stringValue == "x" ? true : nil }
      modeSwitch = (uncontrolled, toolbarField.stringValue)
    }
    text.endEditing()
    record(
      "desktopApi.toolbar.searchSwitchesControlledMode",
      passed: modeSwitch.0.hasSuffix("free") && modeSwitch.1 == "x",
      detail: "\(modeSwitch)"
    )

    // The clear button sends one empty value and one cancel; deleting the last character sends
    // an empty value and no cancel.
    await text.setFieldValue("abc")
    let emptiesBefore = text.fieldEvents().filter(\.isEmpty).count
    let cancelsBefore = text.cancels()
    if let cancelButton = (field.cell as? NSSearchFieldCell)?.cancelButtonCell, let action = cancelButton.action {
      _ = NSApp.sendAction(action, to: cancelButton.target, from: cancelButton)
    }
    await text.waitForJS("field", "")
    let afterClear = (text.fieldEvents().filter(\.isEmpty).count - emptiesBefore, text.cancels() - cancelsBefore, field.stringValue)
    if let editor = text.editor(of: field) {
      editor.insertText("z", replacementRange: editor.selectedRange())
      await text.waitForJS("field", "z")
      editor.insertText("", replacementRange: NSRange(location: 0, length: 1))
      await text.waitForJS("field", "")
    }
    text.endEditing()
    let afterBackspace = (text.fieldEvents().filter(\.isEmpty).count - emptiesBefore, text.cancels() - cancelsBefore)
    record(
      "desktopApi.controls.searchFieldClearButton",
      passed: afterClear == (1, 1, "") && afterBackspace == (2, 1),
      detail: "afterClear=\(afterClear) afterBackspace=\(afterBackspace)"
    )

    // With `sendsWholeSearchString`, JS doesn't have the typed text yet, and clearing still removes it.
    _ = apiFixBridge("setControlledWholeSearch(true)")
    await sleepMs(80)
    let wholeSearchCancels = text.cancels()
    let wholeSearchEvents = text.fieldEvents().count
    var cleared: [String] = []
    for clears in ["button", "escape"] {
      guard let editor = text.editor(of: field) else { continue }
      editor.insertText("abc", replacementRange: editor.selectedRange())
      let typed = field.stringValue
      if clears == "escape" {
        editor.doCommand(by: #selector(NSResponder.cancelOperation(_:)))
      } else if let cancelButton = (field.cell as? NSSearchFieldCell)?.cancelButtonCell, let action = cancelButton.action {
        _ = NSApp.sendAction(action, to: cancelButton.target, from: cancelButton)
      }
      cleared.append("\(typed)>\(field.stringValue)")
    }
    text.endEditing()
    record(
      "desktopApi.controls.searchFieldClearsUnsentText",
      passed: cleared == ["abc>", "abc>"] && text.cancels() - wholeSearchCancels == 2
        && text.fieldEvents().count == wholeSearchEvents,
      detail: "cleared=\(cleared) cancels=\(text.cancels() - wholeSearchCancels) events=\(text.fieldEvents().count - wholeSearchEvents)"
    )
    await runSubmitRightAfterTypingChecks(text)

    _ = apiFixBridge("closeControlledTextWindow()")
    await sleepMs(60)
  }

  /// A submit right after typing, before React rendered what `onValueChange` made of the text, has JS's text.
  private func runSubmitRightAfterTypingChecks(_ text: ControlledTextHarness) async {
    let window = text.window
    func log() -> [String] { apiFixJSON("getControlledTextLog()") as? [String] ?? [] }
    func field(_ name: String) -> NSTextField? {
      if name == "toolbar" {
        return window.toolbar?.items.compactMap { ($0 as? NSSearchToolbarItem)?.searchField }.first
      }
      let fields = window.contentView.map { allSubviews(of: $0) } ?? []
      return name == "combo" ? fields.compactMap { $0 as? NSComboBox }.first : fields.compactMap { $0 as? NSSearchField }.first
    }
    /// Types `typed` after the text `start`, which JS has accepted, and calls `then` in the same turn of the main
    /// thread. Returns what JS heard until 250 ms later.
    func typing(
      _ typed: String = "ab", after start: String = "", into name: String, mode: String, then: (NSTextView) -> Void
    ) async -> [String] {
      text.endEditing()
      _ = apiFixBridge("resetControlledText()")
      _ = await waitUntil { field(name)?.stringValue == "" }
      await sleepMs(60)
      guard let editor = field(name).flatMap(text.editor) else { return ["no editor"] }
      if !start.isEmpty {
        editor.insertText(start, replacementRange: editor.selectedRange())
        await text.waitForJS(name, start)
      }
      _ = apiFixBridge("setControlledTextMode('\(mode)', 0)")
      editor.insertText(typed, replacementRange: editor.selectedRange())
      then(editor)
      await sleepMs(250)
      // After a stall of the main thread, a held submit can still be one turn away.
      await sleepMs(1)
      return log()
    }
    let pressReturn = { (_: NSTextView) in self.sendKeyDown(in: window, characters: "\r", keyCode: 36) }
    let pressTab = { (_: NSTextView) in self.sendKeyDown(in: window, characters: "\t", keyCode: 48) }
    let pressEscape = { (editor: NSTextView) in editor.doCommand(by: #selector(NSResponder.cancelOperation(_:))) }
    let chooseBanana = { (_: NSTextView) in
      guard let combo = field("combo") as? NSComboBox else { return }
      let item = combo.indexOfItem(withObjectValue: "banana")
      guard item != NSNotFound else { return }
      combo.selectItem(at: item)
      combo.objectValue = combo.objectValueOfSelectedItem
      combo.sendAction(combo.action, to: combo.target)
    }

    var failures: [String] = []
    func expect(_ step: String, _ actual: [String], _ expected: [String]) {
      if actual != expected { failures.append("\(step): \(actual)") }
    }
    for name in ["field", "combo", "toolbar"] {
      let heard = await typing(into: name, mode: "upper", then: pressReturn)
      expect("\(name) return", heard, ["\(name) change ab", "\(name) submit AB"])
    }
    let tabbed = await typing(into: "combo", mode: "upper", then: pressTab)
    expect("combo tab", tabbed, ["combo change ab", "combo submit AB"])
    let rebuilt = await typing(into: "toolbar", mode: "upperAndRebuild", then: pressReturn)
    expect("toolbar rebuilt", rebuilt, ["toolbar change ab", "toolbar submit AB"])
    // JS still has the text from before the edits, but it was told about "ab".
    for name in ["field", "combo"] {
      let emptied = await typing(into: name, mode: "accept") { editor in
        editor.insertText("", replacementRange: NSRange(location: 0, length: (editor.string as NSString).length))
        pressReturn(editor)
      }
      expect("\(name) emptied", emptied, ["\(name) change ab", "\(name) change ", "\(name) submit "])
    }
    record(
      "desktopApi.controls.submitRightAfterTyping", passed: failures.isEmpty,
      detail: failures.isEmpty ? "ok" : failures.joined(separator: "; ")
    )

    failures = []
    // JS sets no value, so there is nothing to wait for but the time limit.
    let rejected = await typing(into: "field", mode: "reject", then: pressReturn)
    expect("rejected", rejected, ["field change ab", "field submit ab"])
    let unmounted = await typing(into: "field", mode: "unmount", then: pressReturn)
    expect("unmounted", unmounted, ["field change ab", "field submit ab"])
    // What the user does next comes after the submit.
    let cancelled = await typing(into: "field", mode: "reject") { editor in
      pressReturn(editor)
      pressEscape(editor)
    }
    expect("cancelled", cancelled, ["field change ab", "field submit ab", "field change ", "field cancel"])
    let typedOn = await typing(into: "field", mode: "accept") { editor in
      pressReturn(editor)
      editor.insertText("c", replacementRange: editor.selectedRange())
    }
    expect("typed on", typedOn, ["field change ab", "field submit ab", "field change abc"])
    // A choice from the list is submitted at once, also right after typing.
    var afterChoice: [String] = []
    _ = await typing(into: "combo", mode: "upper") { editor in
      chooseBanana(editor)
      afterChoice = log()
    }
    expect("choice", [afterChoice.last ?? "nothing"], ["combo submit banana"])
    record(
      "desktopApi.controls.submitWithoutAnswer", passed: failures.isEmpty,
      detail: failures.isEmpty ? "ok" : failures.joined(separator: "; ")
    )

    failures = []
    // Both bring back the text JS still has, but it was told about the typed text in between.
    let escaped = await typing(into: "field", mode: "accept", then: pressEscape)
    expect("escape", escaped + [field("field")?.stringValue ?? "no field"], ["field change ab", "field change ", "field cancel", ""])
    let chosen = await typing("x", after: "banana", into: "combo", mode: "accept", then: chooseBanana)
    expect(
      "choice", chosen + [field("combo")?.stringValue ?? "no field"],
      ["combo change banana", "combo change bananax", "combo change banana", "combo submit banana", "banana"]
    )
    record(
      "desktopApi.controls.typedTextReplacedRightAway", passed: failures.isEmpty,
      detail: failures.isEmpty ? "ok" : failures.joined(separator: "; ")
    )
    text.endEditing()
    _ = apiFixBridge("resetControlledText()")
    await sleepMs(60)
  }

  /// A group the user expanded stays open when `items` changes, and disabled context-menu items stay disabled.
  private func runSourceListChecks() async {
    _ = apiFixBridge("openSourceListWindow()")
    guard let window = await waitForWindow(titled: "Source List"),
          let contentView = window.contentView,
          let outline = await waitFor({
            self.allSubviews(of: contentView).compactMap { $0 as? NSOutlineView }.first { $0.numberOfRows >= 2 }
          }),
          let group = outline.item(atRow: 1) else {
      record("desktopApi.sourceList.keepsUserExpansion", passed: false, detail: "fixture window missing")
      _ = apiFixBridge("closeSourceListWindow()")
      return
    }
    let collapsedAtStart = !outline.isItemExpanded(group)
    outline.expandItem(group)
    // The fixture installs its setter from an effect, which can run after the outline first shows its rows: the call
    // is repeated until the setter was there to take it. React then adds the row some time after the call.
    let added = await waitFor { self.apiFixBridge("addSourceListItem()") == "true" ? true : nil } ?? false
    _ = await waitFor { outline.numberOfRows == 5 ? true : nil }
    let newGroup = outline.numberOfRows > 1 ? outline.item(atRow: 1) : nil
    let expandedAfterUpdate = newGroup.map { outline.isItemExpanded($0) } ?? false
    let rowsAfterUpdate = outline.numberOfRows
    // A re-render passes an equal `expandedIds` array, which must not collapse the group.
    let rerendered = await waitFor { self.apiFixBridge("rerenderSourceList()") == "true" ? true : nil } ?? false
    _ = await waitFor { outline.toolTip == "renders 1" ? true : nil }
    let expandedAfterRerender = outline.numberOfRows > 1 && outline.item(atRow: 1).map { outline.isItemExpanded($0) } == true
    record(
      "desktopApi.sourceList.keepsUserExpansion",
      passed: collapsedAtStart && expandedAfterUpdate && rowsAfterUpdate == 5 && expandedAfterRerender
        && outline.toolTip == "renders 1",
      detail: "collapsedAtStart=\(collapsedAtStart) added=\(added) expandedAfterUpdate=\(expandedAfterUpdate) rows=\(rowsAfterUpdate) "
        + "rerendered=\(rerendered) expandedAfterRerender=\(expandedAfterRerender)"
    )

    let rowRect = outline.rect(ofRow: 1)
    let location = outline.convert(NSPoint(x: rowRect.midX, y: rowRect.midY), to: nil)
    let event = NSEvent.mouseEvent(
      with: .rightMouseDown, location: location, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
      windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1
    )
    let menu = event.flatMap { outline.menu(for: $0) }
    menu?.update()
    let states = menu?.items.map { "\($0.title)=\($0.isEnabled)" } ?? []
    record(
      "desktopApi.sourceList.contextMenuHonorsDisabled",
      passed: states == ["Open=true", "Delete=false"],
      detail: "items=\(states)"
    )
    runSourceListDropCheck(outline: outline, window: window)
    await runSourceListSelectionCheck(outline: outline)
    await runSourceListDisabledCheck(outline: outline)
    _ = apiFixBridge("closeSourceListWindow()")
    await sleepMs(60)
  }

  /// A row can be dropped between the rows of another group, but not into itself or what is inside it, and rows of
  /// other lists can't be dropped at all.
  private func runSourceListDropCheck(outline: NSOutlineView, window: NSWindow) {
    let pasteboard = NSPasteboard.withUniqueName()
    defer { pasteboard.releaseGlobally() }
    // The rows are Library, Projects, and Projects' children Alpha, Beta and Added.
    let (library, projects, alpha) = (outline.item(atRow: 0), outline.item(atRow: 1), outline.item(atRow: 2))
    func accepts(_ id: String, into item: Any?) -> Bool {
      pasteboard.clearContents()
      pasteboard.setString(id, forType: NSPasteboard.PasteboardType("dev.nitro.sourcelist.item-id"))
      let info = MockDraggingInfo(pasteboard: pasteboard, window: window, location: .zero)
      return outline.dataSource?.outlineView?(outline, validateDrop: info, proposedItem: item, proposedChildIndex: 0) == .move
    }
    let allowed = [accepts("p2", into: projects), accepts("p2", into: library), accepts("proj", into: nil)]
    let refused = [accepts("proj", into: projects), accepts("proj", into: alpha), accepts("elsewhere", into: projects)]
    record(
      "desktopApi.sourceList.refusesDropIntoItself",
      passed: allowed == [true, true, true] && refused == [false, false, false],
      detail: "allowed=\(allowed) self,child,unknown=\(refused)"
    )
  }

  /// `selectedId` inside a closed group clears the highlight, and opening the group shows it.
  private func runSourceListSelectionCheck(outline: NSOutlineView) async {
    _ = apiFixBridge("setSourceListState({ selectedId: 'proj' })")
    let selectedGroup = await waitUntil { outline.selectedRow == 1 }
    outline.collapseItem(outline.item(atRow: 1))
    _ = apiFixBridge("setSourceListState({ selectedId: 'p1' })")
    await sleepMs(120)
    let rowWhileClosed = outline.selectedRow
    outline.expandItem(outline.item(atRow: 1))
    let rowWhenOpened = outline.selectedRow
    _ = apiFixBridge("setSourceListState({})")
    let cleared = await waitUntil { outline.selectedRow == -1 }
    record(
      "desktopApi.sourceList.selectionInClosedGroup",
      passed: selectedGroup && rowWhileClosed == -1 && rowWhenOpened == 2 && cleared,
      detail: "selectedGroup=\(selectedGroup) rowWhileClosed=\(rowWhileClosed) rowWhenOpened=\(rowWhenOpened) cleared=\(cleared)"
    )
  }

  /// The visible rows dim when the list is disabled, and come back with the same groups open.
  private func runSourceListDisabledCheck(outline: NSOutlineView) async {
    func labelColor() -> NSColor? {
      (outline.view(atColumn: 0, row: 2, makeIfNecessary: true) as? NSTableCellView)?.textField?.textColor
    }
    let enabledColor = labelColor()
    _ = apiFixBridge("setSourceListState({ disabled: true })")
    let disabled = await waitUntil { !outline.isEnabled }
    let disabledColor = labelColor()
    let rowsWhenDisabled = outline.numberOfRows
    _ = apiFixBridge("setSourceListState({})")
    let enabledAgain = await waitUntil { outline.isEnabled }
    record(
      "desktopApi.sourceList.disabledDimsRows",
      passed: disabled && enabledAgain && enabledColor == .labelColor && disabledColor == .disabledControlTextColor
        && labelColor() == .labelColor && rowsWhenDisabled == 5,
      detail: "disabled=\(disabled) colors=\(enabledColor?.description ?? "nil"),\(disabledColor?.description ?? "nil"),"
        + "\(labelColor()?.description ?? "nil") rows=\(rowsWhenDisabled)"
    )
  }

  /// A toolbar keeps the window's title-bar style and restores title and toolbar style when removed.
  private func runToolbarChromeCheck() async {
    _ = apiFixBridge("openChromeToolbarWindow()")
    guard let window = await waitForWindow(titled: "Toolbar Title") else {
      record("desktopApi.toolbar.restoresWindowChrome", passed: false, detail: "fixture window missing")
      _ = apiFixBridge("closeChromeToolbarWindow()")
      return
    }
    let keptStyle = window.titleVisibility == .hidden && window.titlebarAppearsTransparent
      && window.toolbarStyle == .unifiedCompact
    // The tracking separator has no split view here, so the button must still follow the toggle.
    let itemIds = window.toolbar?.items.map(\.itemIdentifier.rawValue) ?? []
    if let toggle = window.toolbar?.items.first(where: { $0.itemIdentifier.rawValue == "NitroToolbarItem.sidebar" }),
       let action = toggle.action {
      _ = NSApp.sendAction(action, to: toggle.target, from: toggle)
    }
    let sidebarToggles = apiFixBridge("getSidebarToggleCount()") ?? ""
    record(
      "desktopApi.toolbar.sidebarToggleFires",
      passed: sidebarToggles == "1" && itemIds.last == "NitroToolbarItem.add",
      detail: "toggles=\(sidebarToggles) items=\(itemIds)"
    )
    func toggle(_ id: String) -> NSButton? {
      window.toolbar?.items.first { $0.itemIdentifier.rawValue == "NitroToolbarItem.\(id)" }?.view as? NSButton
    }
    let togglesBefore = [toggle("info")?.imagePosition, toggle("pin")?.imagePosition]
    _ = apiFixBridge("completeChromeToggles()")
    let togglesUpdated = await waitUntil { toggle("info")?.image != nil && toggle("pin")?.title == "Pin" }
    let togglesAfter = [toggle("info")?.imagePosition, toggle("pin")?.imagePosition]
    record(
      "desktopApi.toolbar.toggleGainsLabelOrSymbol",
      passed: togglesBefore == [.noImage, .imageOnly] && togglesUpdated && togglesAfter == [.imageLeading, .imageLeading],
      detail: "before=\(togglesBefore.map { $0?.rawValue ?? 99 }) updated=\(togglesUpdated) "
        + "after=\(togglesAfter.map { $0?.rawValue ?? 99 })"
    )
    _ = apiFixBridge("unmountChromeToolbar()")
    await sleepMs(120)
    let restored = window.toolbar == nil && window.title == "Chrome Host" && window.toolbarStyle == .automatic
    record(
      "desktopApi.toolbar.restoresWindowChrome",
      passed: keptStyle && restored,
      detail: "keptStyle=\(keptStyle) restored=\(restored) title='\(window.title)' style=\(window.toolbarStyle.rawValue) visibility=\(window.titleVisibility.rawValue)"
    )
    _ = apiFixBridge("closeChromeToolbarWindow()")
    await sleepMs(60)
  }

  /// `titleBarStyle` and `vibrancy` change the native window, and read back what was set.
  private func runWindowStylesCheck() async {
    _ = apiFixBridge("openWindowStylesWindow()")
    guard let window = await waitForWindow(titled: "Window Styles"), let contentView = window.contentView else {
      record("desktopApi.window.titleBarStyles", passed: false, detail: "fixture window missing")
      _ = apiFixBridge("closeWindowStylesWindow()")
      return
    }
    func titleBar(_ style: String) -> String {
      let current = apiFixBridge("setTitleBarStyle('\(style)')") ?? "nil"
      let buttons = [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton]
        .filter { window.standardWindowButton($0)?.isHidden == false }.count
      return "\(current) transparent=\(window.titlebarAppearsTransparent) title=\(window.titleVisibility == .visible) "
        + "fullSize=\(window.styleMask.contains(.fullSizeContentView)) buttons=\(buttons)"
    }
    let titleBars = ["transparent", "hiddenInset", "hidden", "default"].map(titleBar)
    record(
      "desktopApi.window.titleBarStyles",
      passed: titleBars == [
        "transparent transparent=true title=true fullSize=true buttons=3",
        "hiddenInset transparent=true title=false fullSize=true buttons=3",
        "hidden transparent=true title=false fullSize=true buttons=0",
        "default transparent=false title=true fullSize=false buttons=3",
      ],
      detail: "\(titleBars)"
    )
    func vibrancy(_ vibrancy: String) -> (current: String?, materials: [NSVisualEffectView.Material]) {
      let current = apiFixBridge("setVibrancy('\(vibrancy)')")
      return (current, contentView.subviews.compactMap { ($0 as? NSVisualEffectView)?.material })
    }
    let (sidebar, hud, none) = (vibrancy("sidebar"), vibrancy("hud"), vibrancy("none"))
    record(
      "desktopApi.window.vibrancy",
      passed: sidebar == ("sidebar", [.sidebar]) && hud == ("hud", [.hudWindow]) && none == ("none", []),
      detail: "sidebar=\(sidebar) hud=\(hud) none=\(none)"
    )
    _ = apiFixBridge("closeWindowStylesWindow()")
    await sleepMs(60)
  }

  /// Window sizes are content sizes everywhere, `x` alone keeps the centered `y`, and Infinity clears the max size.
  private func runWindowGeometryCheck() {
    let result = apiFixJSON("checkWindowGeometry()") as? [String: Any] ?? [:]
    func frame(_ key: String) -> [String: Double] { result[key] as? [String: Double] ?? [:] }
    let created = frame("created")
    let afterSetSize = frame("afterSetSize")
    let afterSetFrame = frame("afterSetFrame")
    let resized = frame("resized")
    let insetCreated = frame("insetCreated")
    let passed = insetCreated["width"] == 420 && insetCreated["height"] == 300
      && created["width"] == 320 && created["height"] == 300 && created["x"] == 40
      && created["y"] == result["centeredY"] as? Double
      && afterSetSize["width"] == 400 && afterSetSize["height"] == 250
      && afterSetFrame == ["x": 60, "y": 120, "width": 380, "height": 240]
      && resized == ["width": 380, "height": 240]
      && result["maxSizeCleared"] as? Bool == true
    record("desktopApi.window.contentSizesEverywhere", passed: passed, detail: "result=\(result)")
  }

  /// Closing a window ends its sheet: an open panel resolves as cancelled and a message box with -1.
  private func runSheetsEndOnCloseCheck() async {
    _ = apiFixBridge("openSheetsToClose()")
    let panelHost = await waitForWindow(titled: "Sheet Host Panel")
    let alertHost = await waitForWindow(titled: "Sheet Host Alert")
    let sheetsShown = await waitFor { panelHost?.attachedSheet != nil && alertHost?.attachedSheet != nil ? true : nil } ?? false
    _ = apiFixBridge("closeSheetWindows()")
    let results = await waitFor { () -> [String: String]? in
      let current = self.apiFixJSON("getSheetResults()") as? [String: String] ?? [:]
      return current.count == 2 ? current : nil
    } ?? (apiFixJSON("getSheetResults()") as? [String: String] ?? [:])
    record(
      "desktopApi.dialog.sheetsEndWhenWindowCloses",
      passed: sheetsShown && results == ["open": "canceled=true", "message": "buttonIndex=-1"],
      detail: "sheetsShown=\(sheetsShown) results=\(results)"
    )
  }

  /// Close listeners run once each, in the order they were added, even when one calls `destroy()`.
  private func runCloseListenerOrderCheck() {
    let calls = apiFixJSON("checkCloseListenerOrder()") as? [String] ?? []
    record("desktopApi.window.closeListenersOrderedOnce", passed: calls == ["a", "b", "c", "d", "e"], detail: "calls=\(calls)")
  }

  /// `getOpenWindowCount()` no longer counts a window from its close listeners on.
  private func runOpenWindowCountCheck() {
    // The windows the fixture added: after creating its own, in the listener, and right after the call.
    let counts = apiFixJSON("checkOpenWindowCountOnClose()") as? [String: [Int]] ?? [:]
    record(
      "desktopApi.window.openCountExcludesClosingWindow",
      passed: counts == ["close": [1, 0, 0], "destroy": [1, 0, 0]],
      detail: "counts=\(counts)"
    )
  }

  /// Named pasteboards are released only on request, and system pasteboards never.
  private func runNamedPasteboardCheck() {
    let result = apiFixJSON("checkNamedPasteboard()") as? [String: Any] ?? [:]
    record(
      "desktopApi.clipboard.namedPasteboardRelease",
      passed: result["sharedText"] as? String == "shared" && result["afterRelease"] is NSNull
        && result["generalReleaseThrew"] as? Bool == true && result["findReleaseThrew"] as? Bool == true,
      detail: "result=\(result)"
    )
  }

  /// Clearing or changing `selectedId` to an unknown id clears the pop-up and pull-down selection.
  private func runPopUpSelectionCheck() async {
    let name = "desktopApi.popUp.clearsStaleSelection"
    _ = apiFixBridge("openPopUpSelectionWindow()")
    guard let window = await waitForWindow(titled: "Pop-up Selection"), let contentView = window.contentView else {
      record(name, passed: false, detail: "fixture window missing")
      _ = apiFixBridge("closePopUpSelectionWindow()")
      return
    }
    let popUps = await waitFor { () -> [NSPopUpButton]? in
      let found = self.allSubviews(of: contentView).compactMap { $0 as? NSPopUpButton }
      return found.count == 2 ? found : nil
    } ?? []
    let popUp = popUps.first { !$0.pullsDown }
    let pullDown = popUps.first { $0.pullsDown }
    func shown() -> String {
      let selected = popUp?.selectedItem?.representedObject as? String
      let checked = pullDown?.itemArray.filter { $0.state == .on }.compactMap { $0.representedObject as? String } ?? []
      return "\(selected ?? "nil")|\(checked.joined(separator: ","))"
    }
    // React applies a selection some time after the call, so each step waits for what it expects to show.
    func shows(_ expected: String) async -> Bool {
      await waitFor { shown() == expected ? true : nil } ?? false
    }
    // The fixture installs its setter from an effect, which can run after the controls are on screen.
    func select(_ id: String) async -> Bool {
      await waitFor { self.apiFixBridge("setPopUpSelection(\(id))") == "true" ? true : nil } ?? false
    }
    var steps: [String] = []
    var passed = true
    func step(_ label: String, sets id: String?, expects expected: String) async {
      let wasSet: Bool
      if let id { wasSet = await select(id) } else { wasSet = true }
      let matched = await shows(expected)
      passed = passed && wasSet && matched
      steps.append("\(label)=\(shown())\(wasSet ? "" : " (not set)")")
    }
    await step("initial", sets: nil, expects: "two|two")
    await step("unknown", sets: "'missing'", expects: "nil|")
    // A known id in between, so the cleared state below can only come from clearing.
    await step("known", sets: "'one'", expects: "one|one")
    await step("cleared", sets: "null", expects: "nil|")
    record(name, passed: passed, detail: steps.joined(separator: " "))
    _ = apiFixBridge("closePopUpSelectionWindow()")
    await sleepMs(60)
  }

  /// Menu shortcuts support `Cmd++`, function and navigation keys, and unknown keys throw.
  private func runAcceleratorCheck() {
    let errors = apiFixJSON("installAcceleratorMenu()") as? [String: String] ?? [:]
    let allKeys = NSApp.mainMenu?.items.first { $0.submenu?.title == "Keys" }?.submenu?.items ?? []
    let withoutShortcut = ["No Shortcut", "Quit Without Shortcut"]
    let noShortcut = allKeys.filter { withoutShortcut.contains($0.title) }.map(\.keyEquivalent).joined()
    let keys = allKeys.filter { !withoutShortcut.contains($0.title) }
    func scalar(_ value: Int) -> String { String(Character(UnicodeScalar(UInt16(value))!)) }
    let actual = keys.map { "\($0.keyEquivalent)|\($0.keyEquivalentModifierMask.intersection(.deviceIndependentFlagsMask).rawValue)" }
    let expectedKeys: [(String, NSEvent.ModifierFlags)] = [
      ("+", .command), (scalar(NSF5FunctionKey), []), (scalar(NSHomeFunctionKey), .command),
      (scalar(NSPageUpFunctionKey), .option), (scalar(NSDeleteFunctionKey), []), ("+", .command),
    ]
    let expected = expectedKeys.map { "\($0.0)|\($0.1.rawValue)" }
    _ = apiFixBridge("resetAcceleratorMenu()")
    record(
      "desktopApi.menu.acceleratorKeys",
      passed: actual == expected && noShortcut == "" && allKeys.count == keys.count + 2 && errors["unknownMenuKey"]?.contains("Cmd+Foo") == true
        && errors["plusGlobal"] != nil && errors["doublePlusGlobal"]?.contains("Invalid accelerator") == true
        && errors["f13Global"] == nil,
      detail: "keys=\(actual.count) match=\(actual == expected) errors=\(errors)"
    )
  }

  /// `updateMenuItem` leaves AppKit in charge of the role items in the same menu, and renames what the menu bar shows.
  private func runMenuUpdateCheck() {
    _ = apiFixBridge("installUpdatableMenu()")
    let topItem = NSApp.mainMenu?.items.first { $0.title == "Document" }
    let menu = topItem?.submenu
    func isEnabled(_ title: String) -> Bool? {
      menu?.update()
      return menu?.items.first { $0.title == title }?.isEnabled
    }
    let offAtFirst = isEnabled("Off") == false && isEnabled("Special") == true
    _ = apiFixBridge("updateMenuItem('special', { enabled: false })")
    let specialOff = isEnabled("Special") == false
    _ = apiFixBridge("updateMenuItem('special', { enabled: true })")
    _ = apiFixBridge("updateMenuItem('off', { enabled: true })")
    let allOn = isEnabled("Special") == true && isEnabled("Off") == true
    let automatic = menu?.autoenablesItems == true
    _ = apiFixBridge("updateMenuItem('document', { label: 'Note' })")
    let titles = [topItem?.title, menu?.title]
    _ = apiFixBridge("resetAcceleratorMenu()")
    record(
      "desktopApi.menu.updateKeepsRoleItemsAutomatic",
      passed: offAtFirst && specialOff && allOn && automatic,
      detail: "offAtFirst=\(offAtFirst) specialOff=\(specialOff) allOn=\(allOn) autoenablesItems=\(automatic)"
    )
    record("desktopApi.menu.updateRenamesSubmenu", passed: titles == ["Note", "Note"], detail: "titles=\(titles)")
  }

  /// Shortcuts in the application menu run custom items, also in nested submenus, and role items, but nothing inside a
  /// disabled submenu.
  private func runMenuShortcutCheck() {
    // Cmd+Q reaches this handler, which keeps the app running.
    var quits = 0
    let previousHandler = delegate.shouldTerminateHandler
    delegate.shouldTerminateHandler = {
      quits += 1
      return false
    }
    defer { delegate.shouldTerminateHandler = previousHandler }
    _ = apiFixBridge("installShortcutMenu()")
    var handled = ""
    for (key, keyCode) in [("5", 23), ("6", 22), ("7", 26), ("8", 28), ("q", 12)] as [(String, UInt16)] {
      guard let event = NSEvent.keyEvent(
        with: .keyDown, location: .zero, modifierFlags: .command, timestamp: ProcessInfo.processInfo.systemUptime,
        windowNumber: 0, context: nil, characters: key, charactersIgnoringModifiers: key, isARepeat: false, keyCode: keyCode
      ) else { continue }
      if NSApp.mainMenu?.performKeyEquivalent(with: event) == true { handled += key }
    }
    let clicks = apiFixBridge("getShortcutMenuClicks()") ?? "nil"
    _ = apiFixBridge("resetAcceleratorMenu()")
    record(
      "desktopApi.menu.shortcutsRun",
      passed: clicks == "direct nested inside" && quits == 1,
      detail: "clicks=\(clicks) quits=\(quits) handled=\(handled)"
    )
  }

  /// A hot key that other code in the app registered, with an id that a global shortcut also has, is left to that code.
  private func runForeignHotKeyCheck() {
    // Sends the event Carbon sends for a pressed hot key, for every id the shortcut could have.
    func press(signature: OSType) {
      for id in UInt32(1) ... 100 {
        var event: EventRef?
        CreateEvent(nil, OSType(kEventClassKeyboard), UInt32(kEventHotKeyPressed), 0, EventAttributes(kEventAttributeNone), &event)
        guard let event else { continue }
        var hotKeyID = EventHotKeyID(signature: signature, id: id)
        SetEventParameter(
          event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID),
          MemoryLayout<EventHotKeyID>.size, &hotKeyID
        )
        SendEventToEventTarget(event, GetApplicationEventTarget())
        ReleaseEvent(event)
      }
    }
    func presses(signature: OSType) -> String {
      _ = apiFixBridge("registerCountedShortcut()")
      press(signature: signature)
      return apiFixBridge("unregisterCountedShortcut()") ?? "nil"
    }
    let foreign = presses(signature: 0x4F544852) // 'OTHR'
    let own = presses(signature: 0x4E54524F) // 'NTRO'
    record("desktopApi.shortcuts.ignoresForeignHotKeys", passed: foreign == "0" && own == "1", detail: "foreign=\(foreign) own=\(own)")
  }

  /// Files and URLs opened before the first listener (as at cold launch) reach the first listener.
  private func runOpenEventsBeforeListenerCheck() async {
    let fileURL = URL(fileURLWithPath: "/tmp/nitro-early-open.txt")
    guard let deepLink = URL(string: "nitrodemo://early/1"), let liveLink = URL(string: "nitrodemo://live/2") else { return }
    delegate.application(NSApp, open: [fileURL, deepLink])
    DesktopDiagnostics.dispatchNotificationClick(id: "early-click")
    _ = apiFixBridge("listenForOpenEvents()")
    let receivedSynchronously = (apiFixJSON("getOpenEvents()") as? [String: [String]])?["urls"]?.isEmpty == false
    _ = apiFixBridge("listenForOpenEvents()")
    // A URL arriving before the queued ones are delivered must wait behind them.
    delegate.application(NSApp, open: [liveLink])
    DesktopDiagnostics.dispatchNotificationClick(id: "live-click")
    await sleepMs(80)
    let events = apiFixJSON("getOpenEvents()") as? [String: [String]] ?? [:]
    record(
      "desktopApi.app.openEventsBufferedUntilListener",
      passed: !receivedSynchronously && events["files"] == [fileURL.path]
        && events["urls"] == [deepLink.absoluteString, liveLink.absoluteString]
        && events["clicks"] == ["early-click:default", "live-click:default"],
      detail: "receivedSynchronously=\(receivedSynchronously) events=\(events)"
    )
  }

  /// NaN and Infinity from JS clear a selection instead of trapping the process.
  private func runNonFiniteNumbersCheck() async {
    let result = apiFixJSON("openNonFiniteNumbersWindow()") as? [String: Bool] ?? [:]
    let window = await waitForWindow(titled: "Non-finite Numbers")
    _ = await waitFor { () -> Bool? in
      guard let contentView = window?.contentView else { return nil }
      let ready = window?.toolbar?.items.isEmpty == false
        && self.allSubviews(of: contentView).contains { $0 is NSSlider }
      return ready ? true : nil
    }
    let segmentedControls = window?.contentView.map { allSubviews(of: $0).compactMap { $0 as? NSSegmentedControl } } ?? []
    let toolbarSegmented = window?.toolbar?.items.compactMap { $0.view as? NSSegmentedControl }.first
    let single = segmentedControls.first { $0.trackingMode == .selectOne }
    let multi = segmentedControls.first { $0.trackingMode == .selectAny }
    let slider = window?.contentView.flatMap { allSubviews(of: $0).compactMap { $0 as? NSSlider }.first }
    let passed = window != nil && result["cancelBounceThrew"] == true
      && single?.selectedSegment == -1 && toolbarSegmented?.selectedSegment == -1
      && multi?.isSelected(forSegment: 0) == false && multi?.isSelected(forSegment: 1) == true
      && slider?.numberOfTickMarks == 0
    record(
      "desktopApi.controls.nonFiniteNumbersDoNotTrap",
      passed: passed,
      detail: "window=\(window != nil) result=\(result) single=\(single?.selectedSegment ?? -2) toolbar=\(toolbarSegmented?.selectedSegment ?? -2) multi=\(multi.map { [$0.isSelected(forSegment: 0), $0.isSelected(forSegment: 1)] } ?? []) ticks=\(slider?.numberOfTickMarks ?? -1)"
    )
    _ = apiFixBridge("closeNonFiniteNumbersWindow()")
    await sleepMs(60)
  }

  /// Shell promises reject instead of throwing, and `openUrl` refuses `file:` and scheme-less strings.
  private func runShellRejectionCheck() async {
    _ = apiFixBridge("startShellRejectionChecks()")
    var results: [String: String] = [:]
    for _ in 0 ..< 40 {
      await sleepMs(25)
      results = apiFixJSON("getShellRejectionResults()") as? [String: String] ?? [:]
      if results.count == 4 { break }
    }
    let fileUrl = results["fileUrl"] ?? ""
    let noScheme = results["noScheme"] ?? ""
    let allRejected = results.count == 4 && results.values.allSatisfy { $0.hasPrefix("rejected:") }
    record(
      "desktopApi.shell.rejectsUnsafeUrlsAsPromises",
      passed: allRejected && fileUrl.contains("openPath") && noScheme.contains("scheme"),
      detail: "results=\(results)"
    )
  }

  private func allSubviews(of view: NSView) -> [NSView] {
    return view.subviews + view.subviews.flatMap { allSubviews(of: $0) }
  }

  /// Shortcuts and the last-window policy are reset on every reload, not only the first one.
  private func runSecondReloadCleanupCheck() async {
    let name = "desktopApi.reload.cleanupRunsOnEveryReload"
    let prepared = apiFixJSON("prepareReloadCleanup()") as? [String: Any] ?? [:]
    // Queued with no listener before the reload; the reloaded app must not receive it.
    if let staleLink = URL(string: "nitrodemo://stale/3") {
      delegate.application(NSApp, open: [staleLink])
    }
    DesktopDiagnostics.dispatchNotificationClick(id: "stale-click")
    let oldWindow = delegate.window
    delegate.reloadRuntime()
    var reloaded = false
    for _ in 0 ..< 80 {
      await sleepMs(50)
      if delegate.window != nil, delegate.window !== oldWindow,
         evalJS("String(globalThis.__nitroDesktopApiFixBridge !== undefined)") == "true" {
        reloaded = true
        break
      }
    }
    let state = reloaded ? apiFixJSON("getReloadCleanupState()") as? [String: Any] ?? [:] : [:]
    _ = apiFixBridge("listenForOpenEvents()")
    await sleepMs(80)
    let staleEvents = apiFixJSON("getOpenEvents()") as? [String: [String]] ?? [:]
    let noStaleEvents = staleEvents["urls"] == [] && staleEvents["clicks"] == []
    let registeredBefore = prepared["registered"] as? Bool ?? false
    let registeredAfter = state["registeredAfterReload"] as? Bool ?? true
    let policy = state["policy"] as? String ?? ""
    let reRegistered = state["reRegistered"] as? Bool ?? false
    record(
      name,
      passed: registeredBefore && reloaded && !registeredAfter && policy == "keepRunning" && reRegistered && noStaleEvents,
      detail: "registeredBefore=\(registeredBefore) reloaded=\(reloaded) registeredAfter=\(registeredAfter) policy=\(policy) reRegistered=\(reRegistered) staleEvents=\(staleEvents)"
    )
  }
}

/// Drives the controlled-text fixture: focuses fields, reads the JS state and waits for it.
@MainActor
private struct ControlledTextHarness {
  let runner: SelfTestRunner
  let window: NSWindow

  func editor(of target: NSTextField) -> NSTextView? {
    if target.currentEditor() == nil {
      guard window.makeFirstResponder(target) else { return nil }
    }
    guard let editor = target.currentEditor() as? NSTextView else { return nil }
    editor.setSelectedRange(NSRange(location: target.stringValue.utf16.count, length: 0))
    return editor
  }

  func endEditing() {
    _ = window.makeFirstResponder(nil)
  }

  func state() -> [String: Any] {
    guard let raw = runner.evalJS("globalThis.__nitroDesktopApiFixBridge.getControlledText()"),
          let data = raw.data(using: .utf8),
          let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
      return [:]
    }
    return json
  }

  func fieldEvents() -> [String] {
    state()["fieldEvents"] as? [String] ?? []
  }

  func cancels() -> Int {
    state()["cancels"] as? Int ?? -1
  }

  func waitForJS(_ key: String, _ expected: String) async {
    for _ in 0 ..< 80 {
      if state()[key] as? String == expected {
        // Let the commit's prop setters run before the caller reads the field.
        await runner.sleepMs(30)
        return
      }
      await runner.sleepMs(25)
    }
  }

  func setFieldValue(_ value: String) async {
    endEditing()
    _ = runner.evalJS("globalThis.__nitroDesktopApiFixBridge.setControlledField('\(value)')")
    await waitForJS("field", value)
  }

  func typeMidString(into target: NSTextField, jsKey: String) async -> (text: String, caret: Int) {
    guard let editor = editor(of: target) else { return ("<no editor>", -1) }
    editor.insertText("abc", replacementRange: NSRange(location: 0, length: target.stringValue.utf16.count))
    await waitForJS(jsKey, "abc")
    editor.setSelectedRange(NSRange(location: 1, length: 0))
    editor.insertText("X", replacementRange: editor.selectedRange())
    await waitForJS(jsKey, "aXbc")
    return (target.stringValue, editor.selectedRange().location)
  }
}
