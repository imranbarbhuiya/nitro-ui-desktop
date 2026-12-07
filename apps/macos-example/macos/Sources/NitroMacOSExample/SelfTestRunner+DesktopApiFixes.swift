import AppKit
import Foundation
import NitroDesktop

extension SelfTestRunner {
  /// Desktop API regression checks. Runs after the first runtime reload, on the reloaded runtime.
  func runDesktopApiFixChecks() async {
    await runUncontrolledToolbarSearchCheck()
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
}
