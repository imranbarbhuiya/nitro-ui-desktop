public import AppKit
internal import QuartzCore

open class FlippedView: NSView, InteractionControllableView, TransformableView {
  public var isUserInteractionEnabled: Bool = true
  public var nitroTransform = NitroTransformState()
  public var nitroAccessibilityLabel: String?
  public var nitroAccessibilityRole: NSAccessibility.Role?
  var onFrameSizeChanged: ((CGSize) -> Void)?

  /// The fill of this view's own layer. Subclasses with shadows override `nitroBackgroundColor`
  /// to return the fill of their content view instead.
  private var layerBackgroundColor: NSColor?

  var nitroBackgroundColor: NSColor? {
    didSet {
      layerBackgroundColor = nitroBackgroundColor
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
      NitroAnimationContext.performWithoutImplicitAnimations {
        self.ensureLayer().borderColor = self.nitroBorderColor?.cgColor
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
    super.setFrameOrigin(newOrigin)
    applyNitroTransform()
  }

  open override func setFrameSize(_ newSize: NSSize) {
    super.setFrameSize(newSize)
    applyNitroTransform()
    onFrameSizeChanged?(newSize)
  }

  open override func layout() {
    super.layout()
    applyNitroTransform()
  }

  public override func viewDidMoveToSuperview() {
    super.viewDidMoveToSuperview()
    applyNitroTransform()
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
    let layer = ensureLayer()
    let target = nitroTransform.makeCATransform3D(for: bounds.size)
    if NitroAnimationContext.isAnimating, let session = NitroAnimationContext.activeSession {
      let fromValue = session.currentPresentedValue(
        for: layer,
        keyPath: "transform",
        fallback: { NSValue(caTransform3D: layer.transform) }
      )
      NitroAnimationContext.performApplyingModel {
        layer.transform = target
      }
      session.recordLayerChange(
        layer: layer,
        keyPath: "transform",
        fromValue: fromValue,
        readToValue: { [weak layer] in NSValue(caTransform3D: layer?.transform ?? target) },
        syncModel: { [weak self, weak layer] value in
          guard let self, let layer, let nsValue = value as? NSValue else { return }
          let matrix = nsValue.caTransform3DValue
          self.nitroTransform = NitroTransformState.from(
            caTransform3D: matrix,
            size: self.bounds.size,
            previous: self.nitroTransform
          )
          layer.transform = matrix
        }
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

  // MARK: - Accessibility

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
    for subview in view.subviews {
      collectAccessibleText(in: subview, into: &parts)
    }
  }

  open override func isAccessibilityElement() -> Bool {
    if isHidden {
      return false
    }
    if nitroAccessibilityRole != nil || nitroAccessibilityLabel != nil {
      return true
    }
    if activeTapRecognizer != nil && isUserInteractionEnabled {
      return true
    }
    return super.isAccessibilityElement()
  }

  open override func accessibilityRole() -> NSAccessibility.Role? {
    if let nitroAccessibilityRole {
      return nitroAccessibilityRole
    }
    if activeTapRecognizer != nil && isUserInteractionEnabled {
      return .button
    }
    return super.accessibilityRole()
  }

  open override func accessibilityLabel() -> String? {
    if let nitroAccessibilityLabel {
      return nitroAccessibilityLabel
    }
    if activeTapRecognizer != nil {
      var parts: [String] = []
      Self.collectAccessibleText(in: self, into: &parts)
      if !parts.isEmpty {
        return parts.joined(separator: " ")
      }
    }
    return super.accessibilityLabel()
  }

  open override func accessibilityPerformPress() -> Bool {
    guard !isHidden, isUserInteractionEnabled, let tap = activeTapRecognizer else {
      return super.accessibilityPerformPress()
    }
    return tap.accessibilityPressHandler?() ?? false
  }
}
