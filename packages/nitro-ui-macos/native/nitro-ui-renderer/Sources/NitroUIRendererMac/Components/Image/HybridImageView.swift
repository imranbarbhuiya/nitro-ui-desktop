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
  let options: [DropShadowOptions]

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
      root = stage
    }
    let rootLayer = root.ensureLayer()
    NitroAnimationContext.performWithoutImplicitAnimations {
      rootLayer.shouldRasterize = true
    }
  }
}

public final class NitroImageView: FlippedView, ShadowContentHost {
  private var shadowChain: ImageShadowChain?
  var styledContent: FlippedView { shadowChain?.contentView ?? self }

  private let imageContentLayer = CALayer()
  weak var delegate: (any ImageViewLifecycleDelegate)?
  private var attachedSize: CGSize = .zero
  private var attachedScale: CGFloat = 0

  var image: NSImage? {
    didSet { updateDisplayedImage() }
  }

  var tint: NSColor? {
    didSet { updateDisplayedImage() }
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
    ensureLayer().addSublayer(imageContentLayer)
    updateContentGravity()
  }

  public override func isAccessibilityElement() -> Bool {
    return !isHidden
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

  private func updateImageLayerFrame() {
    NitroAnimationContext.performWithoutImplicitAnimations {
      self.imageContentLayer.frame = self.styledContent.bounds
      let styledLayer = self.styledContent.ensureLayer()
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
    }
  }

  private func updateDisplayedImage() {
    let scale = window?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor ?? 2
    let cgImage: CGImage?
    if let image {
      if let tint {
        cgImage = image.tintedCGImage(with: tint)
      } else {
        cgImage = image.nitroCGImage
      }
    } else {
      cgImage = nil
    }
    NitroAnimationContext.performWithoutImplicitAnimations {
      self.imageContentLayer.contents = cgImage
      if let image, let cgImage, image.size.width > 0 {
        self.imageContentLayer.contentsScale = max(1, CGFloat(cgImage.width) / image.size.width)
      } else {
        self.imageContentLayer.contentsScale = scale
      }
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
