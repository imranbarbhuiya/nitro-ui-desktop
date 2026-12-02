public import AppKit
internal import QuartzCore

open class FlippedView: NSView {
  var isUserInteractionEnabled: Bool = true
  var onFrameSizeChanged: ((CGSize) -> Void)?

  var nitroBackgroundColor: NSColor? {
    didSet {
      ensureLayer().backgroundColor = nitroBackgroundColor?.cgColor
    }
  }

  var nitroBorderColor: NSColor? {
    didSet {
      ensureLayer().borderColor = nitroBorderColor?.cgColor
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

  public override func setFrameSize(_ newSize: NSSize) {
    super.setFrameSize(newSize)
    onFrameSizeChanged?(newSize)
  }

  public override func hitTest(_ point: NSPoint) -> NSView? {
    guard isUserInteractionEnabled, !isHidden else {
      return nil
    }
    return super.hitTest(point)
  }

  public override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    effectiveAppearance.performAsCurrentDrawingAppearance {
      self.layer?.backgroundColor = self.nitroBackgroundColor?.cgColor
      self.layer?.borderColor = self.nitroBorderColor?.cgColor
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
