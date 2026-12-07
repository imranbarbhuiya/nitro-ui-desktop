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
/// React commits a new value after the change callback returns. While the field is being edited
/// it keeps the user's text, and a new value from JS is written only when it is not an echo of an
/// older keystroke (which would move the caret back) and no input-method composition is in
/// progress (the composed text is proposed again when it is committed). Callers pass only values
/// that changed. Text that JS never accepts is reverted when editing ends.
final class ControlledTextState {
  private struct Proposal {
    let text: String
    let time: TimeInterval
  }

  /// React answers a change within a few run-loop turns, so an older unanswered change was
  /// rejected and a matching value from JS is a new value, not an echo.
  private static let echoWindow: TimeInterval = 0.5

  private var proposals: [Proposal] = []

  /// Whether changes sent to JS during the current edit may still be answered.
  var isAwaitingValue: Bool {
    removeExpired()
    return !proposals.isEmpty
  }

  /// Records a change about to be sent to JS while the field is being edited.
  func propose(_ text: String) {
    removeExpired()
    proposals.append(Proposal(text: text, time: ProcessInfo.processInfo.systemUptime))
  }

  /// Returns whether `value`, newly set from JS, should be written into `field`.
  func shouldApply(_ value: String, to field: NSTextField) -> Bool {
    removeExpired()
    if let editor = field.currentEditor() as? NSTextView, editor.hasMarkedText() {
      return false
    }
    if let index = proposals.lastIndex(where: { $0.text == value }) {
      proposals.removeFirst(index + 1)
      // JS accepted one of the user's edits; newer keystrokes are still on their way.
      return proposals.isEmpty && field.stringValue != value
    }
    proposals.removeAll()
    return field.stringValue != value
  }

  func reset() {
    proposals.removeAll()
  }

  private func removeExpired() {
    let cutoff = ProcessInfo.processInfo.systemUptime - Self.echoWindow
    proposals.removeAll { $0.time < cutoff }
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
