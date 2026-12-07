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

private final class ImageShadowChain {
  let contentView = FlippedView()
  private(set) var root: FlippedView
  private(set) var stages: [FlippedView] = []
  private(set) var options: [DropShadowOptions]

  init(_ options: [DropShadowOptions], bounds: CGRect) throws {
    self.options = options
    root = contentView
    contentView.frame = bounds
    contentView.autoresizingMask = [.width, .height]
    contentView.isUserInteractionEnabled = false
    for shadow in options {
      guard shadow.offsetX.isFinite, shadow.offsetY.isFinite, shadow.standardDeviation.isFinite,
            shadow.standardDeviation >= 0 else {
        throw RuntimeError("Drop shadows require finite offsets and a nonnegative standard deviation.")
      }
      let color = try resolvedShadowColor(shadow.color)
      let stage = FlippedView(frame: bounds)
      stage.isUserInteractionEnabled = false
      stage.autoresizingMask = [.width, .height]
      stage.addSubview(root)
      let stageLayer = stage.ensureLayer()
      NitroAnimationContext.performWithoutImplicitAnimations {
        stageLayer.shadowColor = color
        stageLayer.shadowOpacity = 1
        stageLayer.shadowRadius = CGFloat(shadow.standardDeviation)
        stageLayer.shadowOffset = CGSize(width: CGFloat(shadow.offsetX), height: CGFloat(shadow.offsetY))
      }
      stages.append(stage)
      root = stage
    }
    let rootLayer = root.ensureLayer()
    NitroAnimationContext.performWithoutImplicitAnimations {
      rootLayer.shouldRasterize = true
    }
  }

  func updateAnimated(_ nextOptions: [DropShadowOptions], session: NitroAnimationSession) throws {
    for (stage, shadow) in zip(stages, nextOptions) {
      guard shadow.offsetX.isFinite, shadow.offsetY.isFinite, shadow.standardDeviation.isFinite,
            shadow.standardDeviation >= 0 else {
        throw RuntimeError("Drop shadows require finite offsets and a nonnegative standard deviation.")
      }
      let nextColor = try resolvedShadowColor(shadow.color)
      let nextRadius = CGFloat(shadow.standardDeviation)
      let nextOffset = CGSize(width: CGFloat(shadow.offsetX), height: CGFloat(shadow.offsetY))
      let stageLayer = stage.ensureLayer()

      let fromColor = session.currentPresentedValue(
        for: stageLayer,
        keyPath: "shadowColor",
        fallback: { stageLayer.shadowColor ?? nextColor }
      )
      let fromRadius = session.currentPresentedValue(
        for: stageLayer,
        keyPath: "shadowRadius",
        fallback: { stageLayer.shadowRadius }
      )
      let fromOffset = session.currentPresentedValue(
        for: stageLayer,
        keyPath: "shadowOffset",
        fallback: { NSValue(size: stageLayer.shadowOffset) }
      )
      NitroAnimationContext.performApplyingModel {
        stageLayer.shadowColor = nextColor
        stageLayer.shadowRadius = nextRadius
        stageLayer.shadowOffset = nextOffset
      }
      session.recordLayerChange(
        layer: stageLayer,
        keyPath: "shadowColor",
        fromValue: fromColor,
        readToValue: { [weak stageLayer] in stageLayer?.shadowColor ?? nextColor },
        syncModel: { [weak stageLayer] value in
          guard let stageLayer, let value else { return }
          let cfObject = value as AnyObject
          if CFGetTypeID(cfObject) == CGColor.typeID {
            stageLayer.shadowColor = (cfObject as! CGColor)
          }
        }
      )
      session.recordLayerChange(
        layer: stageLayer,
        keyPath: "shadowRadius",
        fromValue: fromRadius,
        readToValue: { [weak stageLayer] in stageLayer?.shadowRadius ?? nextRadius },
        syncModel: { [weak stageLayer] value in
          if let num = value as? NSNumber { stageLayer?.shadowRadius = CGFloat(num.doubleValue) }
        }
      )
      session.recordLayerChange(
        layer: stageLayer,
        keyPath: "shadowOffset",
        fromValue: fromOffset,
        readToValue: { [weak stageLayer] in NSValue(size: stageLayer?.shadowOffset ?? nextOffset) },
        syncModel: { [weak stageLayer] value in
          if let size = (value as? NSValue)?.sizeValue { stageLayer?.shadowOffset = size }
        }
      )
    }
    self.options = nextOptions
  }
}

public final class NitroImageView: FlippedView, ShadowContentHost {
  private var shadowChain: ImageShadowChain?
  var styledContent: FlippedView { shadowChain?.contentView ?? self }

  private let imageContentLayer = CALayer()
  private let tintAnimationLayer = CALayer()
  private let tintMaskLayer = CALayer()
  weak var delegate: (any ImageViewLifecycleDelegate)?
  private var attachedSize: CGSize = .zero
  private var attachedScale: CGFloat = 0

  var image: NSImage? {
    didSet { updateDisplayedImage() }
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
    if let explicit = nitroAccessibilityRole {
      return explicit
    }
    if super.accessibilityRole() == .button {
      return .button
    }
    return .image
  }

  public override func accessibilityLabel() -> String? {
    if let explicit = nitroAccessibilityLabel {
      return explicit
    }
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
    // A window live resize changes the size on every drag step; decode for the final size once it ends.
    guard !inLiveResize else { return }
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

  public override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    updateShadowRasterizationScale()
    updateDisplayedImage()
    do {
      if window != nil {
        attachedSize = bounds.size
        attachedScale = window?.backingScaleFactor ?? 2
        try delegate?.willShow()
      } else {
        attachedScale = 0
        try delegate?.willHide()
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

final class HybridImageView: HybridImageViewSpec, ImageViewLifecycleDelegate {
  typealias AllowedChildrenType = Never

  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []
  let view = NitroImageView()

  private var imageLoader: (any HybridImageLoaderSpec)?
  private var needsImageUpdate = false
  private var resetImageBeforeLoad = false

  override init() throws {
    try super.init()
    view.delegate = self
  }

  func setDropShadows(shadows: [DropShadowOptions]) throws {
    try view.setDropShadows(shadows)
  }

  func setTintColor(color: Double?) throws {
    guard let color else {
      view.tint = nil
      return
    }
    guard let rgba = UInt32(exactly: color) else {
      throw RuntimeError(
        "Invalid tint color \(color): expected an integer between 0 and 0xffffffff in 0xRRGGBBAA format."
      )
    }
    view.tint = NSColor(rgba: rgba)
  }

  var image: Variant__any_HybridImageSpec___any_HybridImageLoaderSpec_? {
    didSet {
      if case .first(let previousImage) = oldValue,
         case .first(let currentImage) = image,
         previousImage === currentImage {
        return
      }
      if case .second(let previousLoader) = oldValue,
         case .second(let currentLoader) = image,
         previousLoader === currentLoader {
        return
      }
      if oldValue == nil && image == nil {
        return
      }
      needsImageUpdate = true
    }
  }

  var decodeSize: ImageDecodeSize? {
    didSet {
      if decodeSize != oldValue { needsImageUpdate = true }
    }
  }

  var resizeMode: ResizeMode? {
    didSet {
      view.resizeMode = resizeMode ?? .cover
      if resizeMode != oldValue && decodeSize != .original { needsImageUpdate = true }
    }
  }

  var recyclingKey: String? {
    didSet {
      guard recyclingKey != oldValue else { return }
      resetImageBeforeLoad = true
      needsImageUpdate = true
    }
  }

  func afterUpdate() throws {
    guard needsImageUpdate else { return }
    needsImageUpdate = false
    try updateImage()
  }

  private func updateImage() throws {
    if let previousLoader = imageLoader {
      imageLoader = nil
      try previousLoader.dropImage(forView: self)
    }
    if resetImageBeforeLoad {
      view.image = nil
      resetImageBeforeLoad = false
    }

    switch image {
    case .first(let image):
      view.image = image.nsImage
    case .second(let loader):
      imageLoader = loader
      if view.window != nil {
        try loader.requestImage(forView: self)
      }
    case nil:
      view.image = nil
    }
  }

  func willShow() throws {
    try imageLoader?.requestImage(forView: self)
  }

  func displayPropertiesDidChange() throws {
    try imageLoader?.requestImage(forView: self)
  }

  func layoutSizeDidChange() throws {
    guard decodeSize != .original, resizeMode != .center else { return }
    try imageLoader?.requestImage(forView: self)
  }

  func willHide() throws {
    try imageLoader?.dropImage(forView: self)
  }

  func dispose() {
    do {
      try willHide()
    } catch {
      UIErrorHandler.report(error)
    }
    imageLoader = nil
    image = nil
    needsImageUpdate = false
    resetImageBeforeLoad = false
    view.image = nil
  }
}
