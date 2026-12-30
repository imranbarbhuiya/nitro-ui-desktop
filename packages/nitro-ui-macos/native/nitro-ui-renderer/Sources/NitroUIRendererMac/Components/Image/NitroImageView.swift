public import AppKit
internal import CoreGraphics
internal import NitroModules
internal import QuartzCore

protocol ImageViewLifecycleDelegate: AnyObject {
  func willShow() throws
  func willHide() throws
  func layoutSizeDidChange() throws
  func displayPropertiesDidChange() throws
}

public protocol NativeImageView: View where ViewType == NitroImageView {}

public final class NitroImageView: FlippedView, ShadowContentHost, BoundsFollowingLayersView {
  private var shadowChain: ImageShadowChain?
  var styledContent: FlippedView { shadowChain?.contentView ?? self }

  private let imageContentLayer = CALayer()
  private let tintAnimationLayer = CALayer()
  private let tintMaskLayer = CALayer()
  weak var delegate: (any ImageViewLifecycleDelegate)?
  private var attachedSize: CGSize = .zero
  private var attachedScale: CGFloat = 0
  private var displayedAppearance: NSAppearance.Name?

  var image: NSImage? {
    didSet {
      contentIsStale = false
      // A recycled view that gets the cached image it already shows keeps it as it is.
      guard image !== oldValue else { return }
      updateDisplayedImage()
    }
  }

  var tint: NSColor? {
    didSet { updateTintAppearance(from: oldValue) }
  }

  var resizeMode: ResizeMode = .cover {
    didSet { updateContentGravity() }
  }

  override var nitroBackgroundColor: NSColor? {
    get {
      if let shadowChain { return shadowChain.contentView.nitroBackgroundColor }
      return super.nitroBackgroundColor
    }
    set {
      if let shadowChain { shadowChain.contentView.nitroBackgroundColor = newValue }
      else { super.nitroBackgroundColor = newValue }
    }
  }

  public override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    imageContentLayer.isGeometryFlipped = true
    imageContentLayer.masksToBounds = true
    tintAnimationLayer.isGeometryFlipped = true
    tintAnimationLayer.isHidden = true
    tintMaskLayer.isGeometryFlipped = true
    tintAnimationLayer.mask = tintMaskLayer
    imageContentLayer.addSublayer(tintAnimationLayer)
    ensureLayer().addSublayer(imageContentLayer)
    updateContentGravity()
  }

  public override func accessibilityRole() -> NSAccessibility.Role? {
    if super.accessibilityRole() == .button {
      return .button
    }
    return .image
  }

  public override func accessibilityLabel() -> String? {
    if let description = image?.accessibilityDescription, !description.isEmpty {
      return description
    }
    return super.accessibilityLabel()
  }

  func setDropShadows(_ shadows: [DropShadowOptions]) throws {
    if let shadowChain, shadowChain.options == shadows { return }
    if shadowChain == nil && shadows.isEmpty { return }
    if NitroAnimationContext.isAnimating,
       let session = NitroAnimationContext.activeSession,
       let shadowChain,
       shadowChain.options.count == shadows.count {
      try shadowChain.updateAnimated(shadows, session: session)
      return
    }
    let next: ImageShadowChain?
    if shadows.isEmpty {
      next = nil
    } else {
      next = try ImageShadowChain(shadows, bounds: bounds)
    }
    let fill = nitroBackgroundColor
    let oldContent = styledContent
    let newContent: FlippedView = next?.contentView ?? self
    transferShadowContentStyle(from: oldContent, to: newContent)
    shadowChain?.root.removeFromSuperview()
    shadowChain = next
    if let next {
      super.nitroBackgroundColor = nil
      addSubview(next.root)
      next.contentView.ensureLayer().addSublayer(imageContentLayer)
      updateShadowRasterizationScale()
    } else {
      ensureLayer().addSublayer(imageContentLayer)
    }
    nitroBackgroundColor = fill
    updateImageLayerFrame()
    updateDisplayedImage()
  }

  public override func setFrameSize(_ newSize: NSSize) {
    super.setFrameSize(newSize)
    shadowChain?.root.frame = bounds
    updateImageLayerFrame()
    // A window live resize changes the size on every drag step; decode for the final size once it ends. An image
    // that has had no size yet still loads right away, so it does not stay blank until the resize ends.
    let hadSize = attachedSize.width > 0 && attachedSize.height > 0
    guard !inLiveResize || !hadSize else { return }
    notifyLayoutSizeChangeIfNeeded()
  }

  public override func viewDidEndLiveResize() {
    super.viewDidEndLiveResize()
    notifyLayoutSizeChangeIfNeeded()
  }

  private func notifyLayoutSizeChangeIfNeeded() {
    guard window != nil, bounds.size != attachedSize else { return }
    attachedSize = bounds.size
    do {
      try delegate?.layoutSizeDidChange()
    } catch {
      UIErrorHandler.report(error)
    }
  }

  public override func layout() {
    super.layout()
    shadowChain?.root.frame = bounds
    updateImageLayerFrame()
  }

  // A screen that is covered or on another tab leaves the window with its
  // hierarchy intact and can return in the next frame. Its bitmap stays, so the
  // view does not draw empty while the image loads again.
  private var isOnHiddenScreen: Bool {
    var ancestor: NSView? = self
    while let view = ancestor {
      if view.nextResponder is NSViewController { return true }
      ancestor = view.superview
    }
    return false
  }
  private var keptContentWhileHidden = false

  /// Set once the view is disposed while on screen: its bitmap goes when it leaves the window.
  var releasesContentWhenHidden = false

  /// The bitmap no longer matches what the view should show, so the view asks again when it returns.
  func invalidateKeptContent() {
    contentIsStale = true
  }
  private var contentIsStale = false

  public override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    updateShadowRasterizationScale()
    updateDisplayedImage()
    do {
      if let window {
        let scale = window.backingScaleFactor
        let isCurrent = keptContentWhileHidden && !contentIsStale && image != nil
          && bounds.size == attachedSize && scale == attachedScale
        keptContentWhileHidden = false
        contentIsStale = false
        attachedSize = bounds.size
        attachedScale = scale
        if !isCurrent { try delegate?.willShow() }
      } else if isOnHiddenScreen && !releasesContentWhenHidden {
        keptContentWhileHidden = true
      } else {
        keptContentWhileHidden = false
        attachedScale = 0
        try delegate?.willHide()
        if releasesContentWhenHidden { image = nil }
      }
    } catch {
      UIErrorHandler.report(error)
    }
  }

  public override func viewDidChangeBackingProperties() {
    super.viewDidChangeBackingProperties()
    updateShadowRasterizationScale()
    let scale = window?.backingScaleFactor ?? 2
    guard window != nil, scale != attachedScale else { return }
    attachedScale = scale
    updateDisplayedImage()
    do {
      try delegate?.displayPropertiesDidChange()
    } catch {
      UIErrorHandler.report(error)
    }
  }

  public override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    // Attaching to a window redraws the image anyway; redraw here only for a real appearance change.
    guard image != nil, window != nil, effectiveAppearance.name != displayedAppearance else { return }
    updateDisplayedImage(keepTintAnimationLayer: !tintAnimationLayer.isHidden)
  }

  func updateImageCornerRadius() {
    let styledLayer = styledContent.ensureLayer()
    if NitroAnimationContext.isAnimating, let session = NitroAnimationContext.activeSession {
      let fromRadius = session.currentPresentedValue(
        for: imageContentLayer,
        keyPath: "cornerRadius",
        fallback: { imageContentLayer.cornerRadius }
      )
      NitroAnimationContext.performApplyingModel {
        self.imageContentLayer.cornerRadius = styledLayer.cornerRadius
        self.imageContentLayer.maskedCorners = styledLayer.maskedCorners
        self.imageContentLayer.cornerCurve = styledLayer.cornerCurve
      }
      let targetRadius = styledLayer.cornerRadius
      session.recordLayerChange(
        layer: imageContentLayer,
        keyPath: "cornerRadius",
        fromValue: fromRadius,
        readToValue: { [weak imageContentLayer] in imageContentLayer?.cornerRadius ?? targetRadius },
        syncModel: { [weak imageContentLayer] value in
          if let num = value as? NSNumber { imageContentLayer?.cornerRadius = CGFloat(num.doubleValue) }
        }
      )
      return
    }
    NitroAnimationContext.performWithoutImplicitAnimations {
      self.imageContentLayer.cornerRadius = styledLayer.cornerRadius
      self.imageContentLayer.maskedCorners = styledLayer.maskedCorners
      self.imageContentLayer.cornerCurve = styledLayer.cornerCurve
    }
  }

  var layerPropertiesFollowingBounds: [(layer: CALayer, keyPath: String)] {
    var layers = [imageContentLayer]
    if shadowChain != nil {
      layers.append(styledContent.ensureLayer())
    }
    if !tintAnimationLayer.isHidden {
      layers += [tintAnimationLayer, tintMaskLayer]
    }
    return layers.flatMap { [($0, "bounds"), ($0, "position")] }
  }

  private func updateImageLayerFrame() {
    let targetRect = styledContent.bounds
    let styledLayer = styledContent.ensureLayer()
    if NitroAnimationContext.isAnimating, let session = NitroAnimationContext.activeSession {
      let fromBounds = session.currentPresentedValue(
        for: imageContentLayer,
        keyPath: "bounds",
        fallback: { NSValue(rect: imageContentLayer.bounds) }
      )
      let fromPos = session.currentPresentedValue(
        for: imageContentLayer,
        keyPath: "position",
        fallback: { NSValue(point: imageContentLayer.position) }
      )
      NitroAnimationContext.performApplyingModel {
        self.imageContentLayer.frame = targetRect
        self.tintAnimationLayer.frame = self.imageContentLayer.bounds
        self.tintMaskLayer.frame = self.tintAnimationLayer.bounds
        self.imageContentLayer.cornerRadius = styledLayer.cornerRadius
        self.imageContentLayer.maskedCorners = styledLayer.maskedCorners
        self.imageContentLayer.cornerCurve = styledLayer.cornerCurve
      }
      let targetBounds = imageContentLayer.bounds
      let targetPos = imageContentLayer.position
      session.recordLayerChange(
        layer: imageContentLayer,
        keyPath: "bounds",
        fromValue: fromBounds,
        readToValue: { [weak imageContentLayer] in NSValue(rect: imageContentLayer?.bounds ?? targetBounds) },
        syncModel: { [weak imageContentLayer, weak tintAnimationLayer, weak tintMaskLayer] value in
          if let rect = (value as? NSValue)?.rectValue {
            imageContentLayer?.bounds = rect
            tintAnimationLayer?.frame = rect
            tintMaskLayer?.frame = rect
          }
        }
      )
      session.recordLayerChange(
        layer: imageContentLayer,
        keyPath: "position",
        fromValue: fromPos,
        readToValue: { [weak imageContentLayer] in NSValue(point: imageContentLayer?.position ?? targetPos) },
        syncModel: { [weak imageContentLayer] value in
          if let pt = (value as? NSValue)?.pointValue { imageContentLayer?.position = pt }
        }
      )
      return
    }
    NitroAnimationContext.performWithoutImplicitAnimations {
      self.imageContentLayer.frame = targetRect
      self.tintAnimationLayer.frame = self.imageContentLayer.bounds
      self.tintMaskLayer.frame = self.tintAnimationLayer.bounds
      self.imageContentLayer.cornerRadius = styledLayer.cornerRadius
      self.imageContentLayer.maskedCorners = styledLayer.maskedCorners
      self.imageContentLayer.cornerCurve = styledLayer.cornerCurve
    }
  }

  private func updateContentGravity() {
    let gravity: CALayerContentsGravity
    switch resizeMode {
    case .cover: gravity = .resizeAspectFill
    case .contain: gravity = .resizeAspect
    case .center: gravity = .center
    case .stretch: gravity = .resize
    }
    NitroAnimationContext.performWithoutImplicitAnimations {
      self.imageContentLayer.contentsGravity = gravity
      self.tintMaskLayer.contentsGravity = gravity
    }
  }

  private func updateTintAppearance(from oldTint: NSColor?) {
    if NitroAnimationContext.isAnimating,
       let session = NitroAnimationContext.activeSession,
       let tint,
       let image,
       let cgImage = image.nitroCGImage {
      let scale = image.size.width > 0
        ? max(1, CGFloat(cgImage.width) / image.size.width)
        : (window?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor ?? 2)
      let startColor = oldTint?.cgColor ?? NSColor.clear.cgColor
      let targetColor = tint.cgColor
      if tintAnimationLayer.isHidden {
        NitroAnimationContext.performWithoutImplicitAnimations {
          self.tintAnimationLayer.frame = self.imageContentLayer.bounds
          self.tintMaskLayer.frame = self.tintAnimationLayer.bounds
          self.tintMaskLayer.contents = cgImage
          self.tintMaskLayer.contentsScale = scale
          self.tintAnimationLayer.backgroundColor = startColor
          self.tintAnimationLayer.isHidden = false
        }
      }
      let fromColor = session.currentPresentedValue(
        for: tintAnimationLayer,
        keyPath: "backgroundColor",
        fallback: { tintAnimationLayer.backgroundColor ?? startColor }
      )
      NitroAnimationContext.performApplyingModel {
        self.tintAnimationLayer.backgroundColor = targetColor
      }
      updateDisplayedImage(keepTintAnimationLayer: true)
      session.recordLayerChange(
        layer: tintAnimationLayer,
        keyPath: "backgroundColor",
        fromValue: fromColor ?? startColor,
        readToValue: { [weak tintAnimationLayer] in tintAnimationLayer?.backgroundColor ?? targetColor },
        syncModel: { [weak self, weak tintAnimationLayer] value in
          guard let tintAnimationLayer, let value else { return }
          let cfObject = value as AnyObject
          if CFGetTypeID(cfObject) == CGColor.typeID {
            let frozen = (cfObject as! CGColor)
            tintAnimationLayer.backgroundColor = frozen
            if let frozenColor = NSColor(cgColor: frozen) {
              self?.imageContentLayer.contents = self?.image?.tintedCGImage(with: frozenColor)
            }
          }
        }
      )
      return
    }
    updateDisplayedImage(keepTintAnimationLayer: false)
  }

  private func updateDisplayedImage(keepTintAnimationLayer: Bool = false) {
    let scale = window?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor ?? 2
    var cgImage: CGImage?
    displayedAppearance = effectiveAppearance.name
    if let image {
      // Resolve appearance-dependent representations and colors for this view, not the current thread's
      // drawing appearance. Untinted template images (SF Symbols) draw in the label color, like NSImageView.
      effectiveAppearance.performAsCurrentDrawingAppearance {
        if let tint {
          cgImage = image.tintedCGImage(with: tint)
        } else if image.isTemplate {
          cgImage = image.tintedCGImage(with: .labelColor)
        } else {
          cgImage = image.nitroCGImage
        }
      }
    }
    let resolvedScale: CGFloat
    if let image, let cgImage, image.size.width > 0 {
      resolvedScale = max(1, CGFloat(cgImage.width) / image.size.width)
    } else {
      resolvedScale = scale
    }
    NitroAnimationContext.performWithoutImplicitAnimations {
      if keepTintAnimationLayer == false {
        self.tintAnimationLayer.isHidden = true
      }
      self.imageContentLayer.contents = cgImage
      self.imageContentLayer.contentsScale = resolvedScale
    }
  }

  private func updateShadowRasterizationScale() {
    let scale = window?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor ?? 2
    guard let shadowChain, scale > 0 else { return }
    NitroAnimationContext.performWithoutImplicitAnimations {
      shadowChain.root.ensureLayer().rasterizationScale = scale
    }
  }
}
