public import AppKit
internal import QuartzCore

open class FlippedView: NSView, InteractionControllableView, TransformableView, LayerTransformMirroringView {
  public var isUserInteractionEnabled: Bool = true
  public var nitroTransform = NitroTransformState() {
    didSet {
      if !nitroTransform.isIdentity {
        hasAppliedNonIdentityTransform = true
      }
    }
  }
  var isLayerTransformMirrored = false
  var onFrameSizeChanged: ((CGSize) -> Void)?

  /// The fill of this view's own layer. Subclasses with shadows override `nitroBackgroundColor`
  /// to return the fill of their content view instead.
  private var layerBackgroundColor: NSColor?
  private var hasAppliedLayerColors = false
  private var hasAppliedNonIdentityTransform = false

  var nitroBackgroundColor: NSColor? {
    didSet {
      layerBackgroundColor = nitroBackgroundColor
      guard nitroBackgroundColor != nil || hasAppliedLayerColors else { return }
      hasAppliedLayerColors = layerBackgroundColor != nil || nitroBorderColor != nil
      effectiveAppearance.performAsCurrentDrawingAppearance {
        NitroAnimationContext.performWithoutImplicitAnimations {
          self.ensureLayer().backgroundColor = self.nitroBackgroundColor?.cgColor
        }
      }
    }
  }

  public func setSystemBackgroundColor(_ color: NSColor?) {
    nitroBackgroundColor = color
  }

  var nitroBorderColor: NSColor? {
    didSet {
      guard nitroBorderColor != nil || hasAppliedLayerColors else { return }
      hasAppliedLayerColors = layerBackgroundColor != nil || nitroBorderColor != nil
      effectiveAppearance.performAsCurrentDrawingAppearance {
        NitroAnimationContext.performWithoutImplicitAnimations {
          self.ensureLayer().borderColor = self.nitroBorderColor?.cgColor
        }
      }
    }
  }

  public override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    wantsLayer = true
    _ = ensureLayer()
  }

  @available(*, unavailable)
  public required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  public override var isFlipped: Bool { true }

  public override func acceptsFirstMouse(for event: NSEvent?) -> Bool {
    return isUserInteractionEnabled
  }

  open override func setFrameOrigin(_ newOrigin: NSPoint) {
    let changed = frame.origin != newOrigin
    super.setFrameOrigin(newOrigin)
    applyNitroTransform()
    if changed && NitroScrollView.hasUnscheduledDeferredScrollViews {
      NitroScrollView.scheduleCoalescedFlush(for: self)
    }
  }

  open override func setFrameSize(_ newSize: NSSize) {
    let changed = frame.size != newSize
    super.setFrameSize(newSize)
    applyNitroTransform()
    onFrameSizeChanged?(newSize)
    if changed && NitroScrollView.hasUnscheduledDeferredScrollViews {
      NitroScrollView.scheduleCoalescedFlush(for: self)
    }
  }

  open override func layout() {
    super.layout()
    applyNitroTransform()
  }

  open override func viewWillMove(toSuperview newSuperview: NSView?) {
    super.viewWillMove(toSuperview: newSuperview)
    mirrorLayerTransformIfNeeded(movingTo: newSuperview)
  }

  open override func viewDidMoveToSuperview() {
    super.viewDidMoveToSuperview()
    applyNitroTransform()
    if NitroScrollView.hasUnscheduledDeferredScrollViews {
      NitroScrollView.scheduleCoalescedFlushForAll()
    }
  }

  open override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    applyNitroTransform()
    refreshLayerColors()
  }

  public override func viewWillDraw() {
    super.viewWillDraw()
    applyNitroTransform()
  }

  public func applyNitroTransform() {
    if nitroTransform.isIdentity
      && !hasAppliedNonIdentityTransform
      && !NitroAnimationContext.isAnimating
      && !NitroAnimationRegistry.hasAnyActiveAnimations {
      return
    }
    let layer = ensureLayer()
    let target = makeLayerTransform()
    hasAppliedNonIdentityTransform = !nitroTransform.isIdentity
    if !nitroTransform.isIdentity && NitroScrollView.hasUnscheduledDeferredScrollViews {
      NitroScrollView.scheduleCoalescedFlush(for: self)
    }
    if NitroAnimationContext.isAnimating, let session = NitroAnimationContext.activeSession {
      let fromValue = session.currentPresentedValue(
        for: layer,
        keyPath: "transform",
        fallback: { NSValue(caTransform3D: layer.transform) }
      )
      let fromBounds = session.currentPresentedValue(
        for: layer,
        keyPath: "bounds",
        fallback: { NSValue(rect: self.bounds) }
      )
      NitroAnimationContext.performApplyingModel {
        layer.transform = target
      }
      recordTransformChange(
        in: session,
        layer: layer,
        fromValue: fromValue,
        fromSize: (fromBounds as? NSValue)?.rectValue.size ?? bounds.size
      )
      return
    }
    if !NitroAnimationRegistry.hasActiveAnimation(on: layer, keyPath: "transform"),
       CATransform3DEqualToTransform(layer.transform, target) {
      return
    }
    NitroAnimationContext.performWithoutImplicitAnimations {
      layer.transform = target
    }
  }

  public override func hitTest(_ point: NSPoint) -> NSView? {
    return NitroViewGeometry.hitTest(
      self,
      point: point,
      isUserInteractionEnabled: isUserInteractionEnabled
    )
  }

  public override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    refreshLayerColors()
  }

  private func refreshLayerColors() {
    guard layerBackgroundColor != nil || nitroBorderColor != nil || hasAppliedLayerColors else {
      return
    }
    hasAppliedLayerColors = layerBackgroundColor != nil || nitroBorderColor != nil
    effectiveAppearance.performAsCurrentDrawingAppearance {
      NitroAnimationContext.performWithoutImplicitAnimations {
        self.layer?.backgroundColor = self.layerBackgroundColor?.cgColor
        self.layer?.borderColor = self.nitroBorderColor?.cgColor
      }
    }
  }

  @discardableResult
  func ensureLayer() -> CALayer {
    if !wantsLayer {
      wantsLayer = true
    }
    if let existing = layer {
      return existing
    }
    let created = makeBackingLayer()
    layer = created
    return created
  }

  public override var acceptsFirstResponder: Bool {
    guard isKeyboardFocusablePressable else { return false }
    // Like NSButton, a click presses without taking focus away from a text input.
    switch NSApp.currentEvent?.type {
    case .leftMouseDown, .rightMouseDown, .otherMouseDown: return false
    default: return true
    }
  }

  public override var canBecomeKeyView: Bool {
    return isKeyboardFocusablePressable
  }

  public override var focusRingMaskBounds: NSRect {
    return isKeyboardFocusablePressable ? bounds : .zero
  }

  public override func drawFocusRingMask() {
    guard isKeyboardFocusablePressable else { return }
    let radius = layer?.cornerRadius ?? 0
    if radius > 0 {
      NSBezierPath(roundedRect: bounds, xRadius: radius, yRadius: radius).fill()
    } else {
      bounds.fill()
    }
  }

  public override func keyDown(with event: NSEvent) {
    let flags = event.modifierFlags.intersection([.command, .option, .control, .shift])
    if event.keyCode == 48 || event.charactersIgnoringModifiers == "\t" {
      let forward = !flags.contains(.shift)
      if NitroKeyboardFocusRing.moveFocus(from: self, forward: forward, includePressables: true) {
        return
      }
    } else if isKeyboardFocusablePressable,
              flags.isEmpty,
              let chars = event.charactersIgnoringModifiers,
              chars == " " || chars == "\r" || chars == "\u{03}" {
      if accessibilityPerformPress() {
        return
      }
    }
    super.keyDown(with: event)
  }

  // A native view inside this one that sends Tab through `interpretKeyEvents` gets here. NSView has no `insertTab(_:)`
  // or `insertBacktab(_:)`, so calling super would raise.
  public override func insertTab(_ sender: Any?) {
    if !NitroKeyboardFocusRing.moveFocus(from: self, forward: true, includePressables: true) {
      nextResponder?.doCommand(by: #selector(NSResponder.insertTab(_:)))
    }
  }

  public override func insertBacktab(_ sender: Any?) {
    if !NitroKeyboardFocusRing.moveFocus(from: self, forward: false, includePressables: true) {
      nextResponder?.doCommand(by: #selector(NSResponder.insertBacktab(_:)))
    }
  }

  // MARK: - Accessibility

  var isKeyboardFocusablePressable: Bool {
    guard !isHidden, alphaValue > 0.01, isUserInteractionEnabled else { return false }
    if self is LabelView || self is NitroTextInputHostView { return false }
    return activeTapRecognizer != nil
  }

  /// Whether accessibility sees this view as a button: it is shown and has a single-tap gesture. A button that doesn't
  /// take clicks stays a button and reports itself disabled, as a disabled NSButton does.
  var isAccessibilityButton: Bool {
    return !isHidden && activeTapRecognizer != nil
  }

  /// Whether the view takes clicks, by the rules hit testing uses: it is in a window, and neither it nor any view
  /// above it is hidden, fully transparent, or has interaction off.
  private var isEffectivelyInteractive: Bool {
    guard window != nil else { return false }
    var view: NSView? = self
    while let current = view {
      if current.isHidden || current.alphaValue <= 0.01 {
        return false
      }
      if let controllable = current as? InteractionControllableView, !controllable.isUserInteractionEnabled {
        return false
      }
      view = current.superview
    }
    return true
  }

  /// Views that are accessibility elements with content of their own: a button, a native control, a text input, a
  /// scroll view, or a list. A button's label doesn't take text from inside them, and text inside them doesn't
  /// belong to a button around them.
  static func isAccessibilityBoundary(_ view: NSView) -> Bool {
    if let flipped = view as? FlippedView, flipped.isAccessibilityButton {
      return true
    }
    return isAccessibilityContainerBoundary(view)
  }

  /// The boundaries other than a button: a native control, a text input, a scroll view, or a list.
  static func isAccessibilityContainerBoundary(_ view: NSView) -> Bool {
    return view is NSControl || view is NitroTextInputHostView || view is NSScrollView || view is NativeListView
      || view is NativeListCellView
  }

  private var activeTapRecognizer: NitroTapGestureRecognizer? {
    for recognizer in gestureRecognizers {
      if let tap = recognizer as? NitroTapGestureRecognizer,
         tap.isEnabled,
         tap.numberOfTouchesRequired <= 1 {
        return tap
      }
    }
    return nil
  }

  private static func collectAccessibleText(in view: NSView, into parts: inout [String]) {
    if view.isHidden || view.alphaValue <= 0.01 {
      return
    }
    if let label = view as? LabelView {
      if let text = label.text?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty {
        parts.append(text)
      }
      return
    }
    for subview in view.subviews where !isAccessibilityBoundary(subview) {
      collectAccessibleText(in: subview, into: &parts)
    }
  }

  open override func isAccessibilityElement() -> Bool {
    if isHidden {
      return false
    }
    if isAccessibilityButton {
      return true
    }
    return super.isAccessibilityElement()
  }

  open override func accessibilityRole() -> NSAccessibility.Role? {
    if isAccessibilityButton {
      return .button
    }
    return super.accessibilityRole()
  }

  open override func accessibilityLabel() -> String? {
    if activeTapRecognizer != nil {
      var parts: [String] = []
      Self.collectAccessibleText(in: self, into: &parts)
      if !parts.isEmpty {
        return parts.joined(separator: " ")
      }
    }
    return super.accessibilityLabel()
  }

  /// AppKit's own controls report `AXEnabled`, and accessibility clients such as XCTest treat an element without it
  /// as disabled and won't press it. A button is enabled while it takes clicks; text and other elements are enabled.
  open override func isAccessibilityEnabled() -> Bool {
    if isAccessibilityButton {
      return isEffectivelyInteractive
    }
    return true
  }

  open override func accessibilityPerformPress() -> Bool {
    guard isAccessibilityButton, let tap = activeTapRecognizer else {
      return super.accessibilityPerformPress()
    }
    // A disabled button does nothing, as a click on it does nothing.
    guard isEffectivelyInteractive else { return false }
    return tap.accessibilityPressHandler?() ?? false
  }
}

/// Shared macOS Tab / Shift-Tab keyboard focus ring across Nitro text inputs, pressables, and native controls.
@MainActor
enum NitroKeyboardFocusRing {
  static func focusableViews(in root: NSView, includePressables: Bool) -> [NSView] {
    var result: [NSView] = []
    collectFocusableViews(in: root, includePressables: includePressables, into: &result)
    return result
  }

  @discardableResult
  static func moveFocus(from current: NSView, forward: Bool, includePressables: Bool) -> Bool {
    guard let window = current.window, let contentView = window.contentView else { return false }
    let items = focusableViews(in: contentView, includePressables: includePressables)
    guard items.count > 1, let index = items.firstIndex(where: { $0 === current }) else {
      return false
    }
    let nextIndex = forward
      ? (index + 1) % items.count
      : (index - 1 + items.count) % items.count
    return window.makeFirstResponder(items[nextIndex])
  }

  @discardableResult
  static func focusFirst(in window: NSWindow, forward: Bool) -> Bool {
    guard let contentView = window.contentView else { return false }
    let includePressables = NSApp.isFullKeyboardAccessEnabled
    var items = focusableViews(in: contentView, includePressables: includePressables)
    if items.isEmpty && !includePressables {
      items = focusableViews(in: contentView, includePressables: true)
    }
    guard let target = forward ? items.first : items.last else { return false }
    return window.makeFirstResponder(target)
  }

  private static func collectFocusableViews(
    in view: NSView,
    includePressables: Bool,
    into result: inout [NSView]
  ) {
    if view.isHidden || view.alphaValue <= 0.01 {
      return
    }
    if let controllable = view as? any InteractionControllableView, !controllable.isUserInteractionEnabled {
      return
    }
    if let editor = view as? NitroTextEditorView, editor.isEditable {
      result.append(editor)
      return
    }
    if includePressables {
      if let flipped = view as? FlippedView, flipped.isKeyboardFocusablePressable {
        result.append(flipped)
        return
      }
      if let control = view as? NSControl, control.isEnabled, control.canBecomeKeyView {
        result.append(control)
        return
      }
    }
    for subview in view.subviews {
      collectFocusableViews(in: subview, includePressables: includePressables, into: &result)
    }
  }
}
