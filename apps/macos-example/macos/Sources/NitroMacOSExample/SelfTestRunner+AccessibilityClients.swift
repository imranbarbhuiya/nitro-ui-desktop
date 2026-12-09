import AppKit
import Foundation

/// What accessibility clients such as agent-device and XCTest read: a NitroUI button is enabled, framed where it is
/// drawn, found by hit testing at its center, and labelled once (its text isn't a second element). The answers come
/// from the views on the main thread, as the accessibility server reads them; `partB.accessibility.rolesLabelsAndPress`
/// covers AXPress.
extension SelfTestRunner {
  func runAccessibilityClientChecks(window: NSWindow, contentView: NSView) async {
    let name = "accessibility.clientsSeeEnabledPressableButtons"
    guard await clickTab("Tab:Counter", in: window, contentView: contentView),
          let button = findViewContainingText(in: contentView, exact: "Increment Counter"),
          let buttonText = findTextView(in: contentView, prefix: "Increment Counter"),
          let countText = findTextView(in: contentView, prefix: "Count: ") else {
      record(name, passed: false, detail: "Counter tab, its button or its count missing")
      return
    }
    await sleepMs(80)

    let enabled = button.isAccessibilityEnabled() && countText.isAccessibilityEnabled()
    let labelledOnce = button.accessibilityLabel() == "Increment Counter" && !buttonText.isAccessibilityElement()
      && countText.isAccessibilityElement()
    let screenFrame = window.convertToScreen(button.convert(button.bounds, to: nil))
    let framed = button.accessibilityFrame() == screenFrame && !screenFrame.isEmpty
    let center = NSPoint(x: screenFrame.midX, y: screenFrame.midY)
    let hit = window.accessibilityHitTest(center) as AnyObject?
    let hitTestsToButton = hit === button
    let windowTitled = !window.title.isEmpty && window.accessibilityTitle() == window.title

    record(
      name,
      passed: enabled && labelledOnce && framed && hitTestsToButton && windowTitled,
      detail: "enabled=\(enabled) labelledOnce=\(labelledOnce) framed=\(framed) hit=\(hitTestsToButton) windowTitle='\(window.accessibilityTitle() ?? "")'"
    )
  }
}
