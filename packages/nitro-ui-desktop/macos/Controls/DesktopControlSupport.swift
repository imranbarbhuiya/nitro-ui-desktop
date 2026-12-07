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

  /// Converts a JS number to an `Int`, or `nil` for NaN, infinities and values outside `Int`.
  static func integer(from value: Double) -> Int? {
    guard value.isFinite else { return nil }
    return Int(exactly: value.rounded(.towardZero))
  }

  /// Applies labels, symbols, tooltips, enabled state and widths to a segmented control.
  static func applySegments(_ segments: [SegmentedSegment], to control: NSSegmentedControl) {
    control.segmentCount = segments.count
    for (index, segment) in segments.enumerated() {
      control.setLabel(segment.label ?? "", forSegment: index)
      control.setImage(sfSymbol(segment.symbolName, description: segment.label ?? segment.id), forSegment: index)
      control.setImageScaling(.scaleProportionallyDown, forSegment: index)
      control.setToolTip(segment.tooltip, forSegment: index)
      control.setEnabled(!(segment.disabled ?? false), forSegment: index)
      if let width = segment.width, width.isFinite, width > 0 {
        control.setWidth(CGFloat(width), forSegment: index)
      } else {
        control.setWidth(0, forSegment: index)
      }
    }
  }

  /// Selects one segment, or clears the selection when `index` is missing or out of range.
  static func selectSegment(at index: Double?, in control: NSSegmentedControl) {
    let count = control.segmentCount
    if let selected = index.flatMap(integer(from:)), selected >= 0, selected < count {
      control.selectedSegment = selected
    } else {
      for segment in 0 ..< count {
        control.setSelected(false, forSegment: segment)
      }
    }
  }

  /// Runs AppKit teardown on the main thread. `deinit` can run on the JS garbage collector's
  /// thread; teardown that starts there moves to the next main-loop turn, and the closure keeps
  /// the AppKit objects it captures alive until then so they are also released on the main thread.
  static func onMainThread(_ body: @escaping () -> Void) {
    if Thread.isMainThread {
      body()
    } else {
      DispatchQueue.main.async(execute: body)
    }
  }

  /// Detaches a control from its action proxy on the main thread. Safe to call from `deinit`.
  static func detachAction(of control: NSControl, proxy: ControlActionProxy, host: NSView) {
    onMainThread {
      withExtendedLifetime(host) {
        proxy.onAction = nil
        control.target = nil
        control.action = nil
      }
    }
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
