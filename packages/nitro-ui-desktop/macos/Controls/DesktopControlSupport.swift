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

/// Tracks the values JS sets on a controlled control. A user change is proposed to JS; when JS
/// does not set a new value while handling it, `restore` shows the value JS last set again, so the
/// control never keeps a state JS rejected.
final class ControlledValue {
  private var generation: UInt64 = 0

  /// Call whenever JS sets the controlled value.
  func valueDidChange() {
    generation &+= 1
  }

  func propose(restore: () -> Void, _ send: () throws -> Void) {
    let expected = generation
    do {
      try send()
    } catch {
      DesktopErrorHandler.report(error)
    }
    if generation == expected {
      restore()
    }
  }
}

/// Keeps an editable text control in step with a value controlled from JS while the user types.
///
/// React commits the new value after the change callback returns. While the field is being
/// edited it keeps the user's text, and a value from JS is written only when it differs from
/// every change proposed since: an echo of an older keystroke would otherwise move the caret back
/// and break input method composition. Text that JS never accepts is reverted when editing ends.
final class ControlledTextState {
  private var proposals: [String] = []

  /// Whether changes sent to JS during the current edit have not been answered yet.
  var isAwaitingValue: Bool {
    !proposals.isEmpty
  }

  /// Records a change about to be sent to JS while the field is being edited.
  func propose(_ text: String) {
    proposals.append(text)
  }

  /// Returns whether `value`, just set from JS, should be written into a field showing `current`.
  func shouldApply(_ value: String, current: String) -> Bool {
    if let index = proposals.lastIndex(of: value) {
      proposals.removeFirst(index + 1)
      // JS accepted one of the user's edits; newer keystrokes are still on their way.
      return proposals.isEmpty && current != value
    }
    proposals.removeAll()
    return current != value
  }

  func reset() {
    proposals.removeAll()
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
