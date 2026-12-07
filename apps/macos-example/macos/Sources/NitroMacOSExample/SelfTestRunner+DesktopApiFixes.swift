import AppKit
import Foundation
import NitroDesktop

extension SelfTestRunner {
  /// Desktop API regression checks. Runs after the first runtime reload, on the reloaded runtime.
  func runDesktopApiFixChecks() async {
    await runUncontrolledToolbarSearchCheck()
    await runOpenEventsBeforeListenerCheck()
    await runNonFiniteNumbersCheck()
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
    for _ in 0 ..< 40 {
      if let window = NSApp.windows.first(where: { $0.title == title && $0.isVisible }) {
        return window
      }
      await sleepMs(25)
    }
    return nil
  }

  /// A toolbar search item without `searchValue` keeps what the user types, across re-renders.
  private func runUncontrolledToolbarSearchCheck() async {
    let name = "desktopApi.toolbar.uncontrolledSearchKeepsText"
    _ = apiFixBridge("openUncontrolledToolbarWindow()")
    guard let window = await waitForWindow(titled: "Uncontrolled Toolbar"),
          let searchItem = window.toolbar?.items.compactMap({ $0 as? NSSearchToolbarItem }).first else {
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

  /// Files and URLs opened before the first listener (as at cold launch) reach the first listener.
  private func runOpenEventsBeforeListenerCheck() async {
    let fileURL = URL(fileURLWithPath: "/tmp/nitro-early-open.txt")
    guard let deepLink = URL(string: "nitrodemo://early/1") else { return }
    delegate.application(NSApp, open: [fileURL, deepLink])
    _ = apiFixBridge("listenForOpenEvents()")
    let receivedSynchronously = (apiFixJSON("getOpenEvents()") as? [String: [String]])?["urls"]?.isEmpty == false
    _ = apiFixBridge("listenForOpenEvents()")
    await sleepMs(80)
    let events = apiFixJSON("getOpenEvents()") as? [String: [String]] ?? [:]
    record(
      "desktopApi.app.openEventsBufferedUntilListener",
      passed: !receivedSynchronously && events["files"] == [fileURL.path] && events["urls"] == [deepLink.absoluteString],
      detail: "receivedSynchronously=\(receivedSynchronously) events=\(events)"
    )
  }

  /// NaN and Infinity from JS clear a selection instead of trapping the process.
  private func runNonFiniteNumbersCheck() async {
    let result = apiFixJSON("openNonFiniteNumbersWindow()") as? [String: Bool] ?? [:]
    let window = await waitForWindow(titled: "Non-finite Numbers")
    await sleepMs(80)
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

  private func allSubviews(of view: NSView) -> [NSView] {
    return view.subviews + view.subviews.flatMap { allSubviews(of: $0) }
  }

  /// Shortcuts and the last-window policy are reset on every reload, not only the first one.
  private func runSecondReloadCleanupCheck() async {
    let name = "desktopApi.reload.cleanupRunsOnEveryReload"
    let prepared = apiFixJSON("prepareReloadCleanup()") as? [String: Any] ?? [:]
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
    let registeredBefore = prepared["registered"] as? Bool ?? false
    let registeredAfter = state["registeredAfterReload"] as? Bool ?? true
    let policy = state["policy"] as? String ?? ""
    let reRegistered = state["reRegistered"] as? Bool ?? false
    record(
      name,
      passed: registeredBefore && reloaded && !registeredAfter && policy == "keepRunning" && reRegistered,
      detail: "registeredBefore=\(registeredBefore) reloaded=\(reloaded) registeredAfter=\(registeredAfter) policy=\(policy) reRegistered=\(reRegistered)"
    )
  }
}
