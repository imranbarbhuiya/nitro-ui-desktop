public import AppKit
internal import QuartzCore

open class FlippedView: NSView, InteractionControllableView, TransformableView {
  public var isUserInteractionEnabled: Bool = true
  public var nitroTransform = NitroTransformState()
  var onFrameSizeChanged: ((CGSize) -> Void)?

  var nitroBackgroundColor: NSColor? {
    didSet {
      NitroAnimationContext.performWithoutImplicitAnimations {
        self.ensureLayer().backgroundColor = self.nitroBackgroundColor?.cgColor
      }
    }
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

  public override func setFrameOrigin(_ newOrigin: NSPoint) {
    super.setFrameOrigin(newOrigin)
    applyNitroTransform()
  }

  public override func setFrameSize(_ newSize: NSSize) {
    super.setFrameSize(newSize)
    applyNitroTransform()
    onFrameSizeChanged?(newSize)
  }

  public override func layout() {
    super.layout()
    applyNitroTransform()
  }

  public override func viewDidMoveToSuperview() {
    super.viewDidMoveToSuperview()
    applyNitroTransform()
  }

  public override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    applyNitroTransform()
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
    effectiveAppearance.performAsCurrentDrawingAppearance {
      NitroAnimationContext.performWithoutImplicitAnimations {
        self.layer?.backgroundColor = self.nitroBackgroundColor?.cgColor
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
}
