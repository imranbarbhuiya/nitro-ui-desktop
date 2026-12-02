public import AppKit
internal import Foundation
internal import NitroLayout
internal import NitroModules
internal import NitroUIRenderer
internal import QuartzCore

/// Flipped container hosting a real AppKit `NSView`/`NSControl` inside NitroUI's layout tree.
/// Leaves `isAccessibilityElement() == false` so AppKit exposes the native control's own
/// accessibility role, value, title, actions, and focus ring directly.
final class DesktopControlHostView<Control: NSView>: FlippedView {
  let control: Control
  var onMovedToWindow: ((NSWindow?) -> Void)?

  init(control: Control) {
    self.control = control
    super.init(frame: .zero)
    layer?.masksToBounds = false
    control.frame = bounds
    control.autoresizingMask = [.width, .height]
    addSubview(control)
  }

  override func isAccessibilityElement() -> Bool {
    return false
  }

  override func layout() {
    super.layout()
    if control.frame != bounds {
      control.frame = bounds
    }
  }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    onMovedToWindow?(window)
  }
}

/// Small Objective-C target proxy so AppKit controls never hold a direct ObjC target reference
/// to a non-NSObject Swift `HybridObject` (and never form a retain cycle).
final class ControlActionProxy: NSObject {
  var onAction: ((Any?) -> Void)?

  @objc func handleAction(_ sender: Any?) {
    onAction?(sender)
  }
}

enum DesktopControlHelpers {
  static func toNSControlSize(_ size: ControlSize) -> NSControl.ControlSize {
    switch size {
    case .mini:
      return .mini
    case .small:
      return .small
    case .regular:
      return .regular
    case .large:
      return .large
    }
  }

  static func systemFont(for size: ControlSize) -> NSFont {
    return NSFont.systemFont(ofSize: NSFont.systemFontSize(for: toNSControlSize(size)))
  }

  static func nsColor(from rgba: Double?) -> NSColor? {
    guard let rgba, let packed = UInt32(exactly: rgba) else { return nil }
    return NSColor(rgba: packed)
  }

  static func sfSymbol(_ name: String?, description: String? = nil) -> NSImage? {
    guard let name, !name.isEmpty else { return nil }
    return NSImage(systemSymbolName: name, accessibilityDescription: description ?? name)
  }

  static func applyWithoutAnimation(_ body: () -> Void) {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    body()
    CATransaction.commit()
  }

  static func makeMeasuredLayoutNode(
    measure: @escaping () -> CGSize
  ) -> LayoutNode {
    return LayoutNode(measure: { width, widthMode, height, heightMode in
      let intrinsic = measure()
      var measuredWidth = Float(max(0, ceil(intrinsic.width)))
      var measuredHeight = Float(max(0, ceil(intrinsic.height)))

      if widthMode == NLMeasureExactly {
        measuredWidth = width
      } else if widthMode == NLMeasureAtMost {
        measuredWidth = min(measuredWidth, width)
      }

      if heightMode == NLMeasureExactly {
        measuredHeight = height
      } else if heightMode == NLMeasureAtMost {
        measuredHeight = min(measuredHeight, height)
      }

      return NLSize(width: measuredWidth, height: measuredHeight)
    })
  }
}
