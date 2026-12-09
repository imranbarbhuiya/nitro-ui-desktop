internal import AppKit
internal import CoreText
internal import Foundation
internal import QuartzCore

private let srgbColorSpace: CGColorSpace =
  CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()

private let labelBitmapInfo: UInt32 =
  CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue

/// Immutable resolved text styling shared across labels with identical typography props.
final class LabelResolvedStyle {
  let font: NSFont
  let color: NSColor
  let lineHeight: CGFloat?
  let defaultLineHeight: CGFloat
  let textKitAttributes: [NSAttributedString.Key: Any]
  let coreTextAttributes: CFDictionary
  private var cachedEllipsisLine: CTLine?

  init(
    font: NSFont,
    color: NSColor,
    lineHeight: CGFloat?,
    paragraphStyle: NSParagraphStyle
  ) {
    self.font = font
    self.color = color
    self.lineHeight = lineHeight
    let fontMetricsHeight = max(0, font.ascender - font.descender + font.leading)
    self.defaultLineHeight = fontMetricsHeight
    self.textKitAttributes = [
      .font: font,
      .foregroundColor: color,
      .paragraphStyle: paragraphStyle,
    ]
    let ctDict: [CFString: Any] = [
      kCTFontAttributeName: font as CTFont,
      kCTForegroundColorAttributeName: color.cgColor,
    ]
    self.coreTextAttributes = ctDict as CFDictionary
  }

  func ellipsisLine() -> CTLine {
    if let cachedEllipsisLine {
      return cachedEllipsisLine
    }
    let attr = CFAttributedStringCreate(kCFAllocatorDefault, "\u{2026}" as CFString, coreTextAttributes)!
    let line = CTLineCreateWithAttributedString(attr)
    cachedEllipsisLine = line
    return line
  }
}

/// Shared main-thread TextKit scratch stack for multi-line measurement and drawing.
/// Disabling background layout keeps UIFoundation's global dirty-layout-manager weak pointer
/// array empty and avoids O(N^2) removal scans when thousands of labels mount together.
@MainActor
private final class SharedMultilineTextKit {
  static let shared = SharedMultilineTextKit()

  let storage = NSTextStorage()
  let layoutManager = NSLayoutManager()
  let container = NSTextContainer(size: .zero)

  private weak var loadedText: NSAttributedString?
  private var loadedAlignment: NSTextAlignment = .natural
  private var loadedLines: Int = 0
  private var loadedBreakMode: NSLineBreakMode = .byTruncatingTail

  private init() {
    layoutManager.backgroundLayoutEnabled = false
    container.lineFragmentPadding = 0
    container.maximumNumberOfLines = 0
    container.lineBreakMode = .byTruncatingTail
    layoutManager.addTextContainer(container)
    storage.addLayoutManager(layoutManager)
  }

  func load(
    attributedText: NSAttributedString,
    alignment: NSTextAlignment,
    numberOfLines: Int,
    lineBreakMode: NSLineBreakMode
  ) {
    if loadedText !== attributedText || loadedAlignment != alignment {
      storage.setAttributedString(attributedText)
      if storage.length > 0 {
        let fullRange = NSRange(location: 0, length: storage.length)
        var needsAlignmentPatch = false
        storage.enumerateAttribute(.paragraphStyle, in: fullRange) { value, _, stop in
          if let ps = value as? NSParagraphStyle, ps.alignment != alignment {
            needsAlignmentPatch = true
            stop.pointee = true
          }
        }
        if needsAlignmentPatch {
          storage.beginEditing()
          storage.enumerateAttribute(.paragraphStyle, in: fullRange) { value, range, _ in
            let mutable = (value as? NSParagraphStyle)?.mutableCopy() as? NSMutableParagraphStyle
              ?? NSMutableParagraphStyle()
            mutable.alignment = alignment
            storage.addAttribute(.paragraphStyle, value: mutable, range: range)
          }
          storage.endEditing()
        }
      }
      loadedText = attributedText
      loadedAlignment = alignment
    }
    if loadedLines != numberOfLines {
      container.maximumNumberOfLines = numberOfLines
      loadedLines = numberOfLines
    }
    if loadedBreakMode != lineBreakMode {
      container.lineBreakMode = lineBreakMode
      loadedBreakMode = lineBreakMode
    }
  }
}

private func containsLineBreak(_ text: String) -> Bool {
  for scalar in text.unicodeScalars {
    switch scalar.value {
    case 0x0A, 0x0B, 0x0C, 0x0D, 0x85, 0x2028, 0x2029:
      return true
    default:
      continue
    }
  }
  return false
}

private func configureTextContext(_ context: CGContext) {
  context.setAllowsAntialiasing(true)
  context.setShouldAntialias(true)
  context.setAllowsFontSmoothing(false)
  context.setAllowsFontSubpixelPositioning(true)
  context.setShouldSubpixelPositionFonts(true)
  context.setAllowsFontSubpixelQuantization(true)
  context.setShouldSubpixelQuantizeFonts(true)
}

final class LabelView: FlippedView {
  private var renderedText: String = ""
  private var style: LabelResolvedStyle?
  private var multilineAttributedText: NSAttributedString?
  private var isSingleLineFastPath = false

  // Lazily built CoreText line for single-line labels (shared between measure and draw).
  private var cachedCTLine: CTLine?
  private var cachedLineWidth: CGFloat = 0
  private var cachedLineAscent: CGFloat = 0
  private var cachedLineDescent: CGFloat = 0
  private var cachedLineLeading: CGFloat = 0
  private var cachedTruncatedLine: CTLine?
  private var cachedTruncatedWidth: CGFloat = -1
  private var cachedTruncatedDrawWidth: CGFloat = 0

  private var appliedParagraphAlignment: NSTextAlignment = .natural
  private var appliedLayoutDirection: NSUserInterfaceLayoutDirection = .leftToRight
  private var contentVersion: UInt64 = 0
  private var uploadedVersion: UInt64 = UInt64.max
  private var uploadedBoundsSize: CGSize = CGSize(width: -1, height: -1)
  private var uploadedScale: CGFloat = 0
  private var uploadedColorSpace: CGColorSpace?
  private var uploadedAlignment: NSTextAlignment = .natural
  private var uploadedLayoutDirection: NSUserInterfaceLayoutDirection = .leftToRight
  weak var deferredScrollView: NitroScrollView?
  var deferredSlotIndex: Int = -1

  var text: String?
  var paragraphAlignment: TextAlignment?

  var resolvedParagraphAlignment: NSTextAlignment {
    switch paragraphAlignment {
    case .center: return .center
    case .start: return userInterfaceLayoutDirection == .rightToLeft ? .right : .left
    case .end: return userInterfaceLayoutDirection == .rightToLeft ? .left : .right
    case .justify: return .justified
    case nil: return .natural
    }
  }

  var numberOfLines: Int = 0
  var lineBreakMode: NSLineBreakMode = .byTruncatingTail

  var contentInsets: NSEdgeInsets = NSEdgeInsets() {
    didSet {
      guard contentInsets.top != oldValue.top
        || contentInsets.left != oldValue.left
        || contentInsets.bottom != oldValue.bottom
        || contentInsets.right != oldValue.right
      else { return }
      invalidateTruncatedLine()
      markContentDirty()
    }
  }

  override var wantsUpdateLayer: Bool { true }

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    // Match UILabel: labels do not intercept pointer clicks unless gesture recognizers are attached.
    isUserInteractionEnabled = false
    layerContentsRedrawPolicy = .onSetNeedsDisplay
    if #available(macOS 14.0, *) {
      clipsToBounds = true
    }
  }

  private func markContentDirty() {
    contentVersion &+= 1
    needsDisplay = true
  }

  func applyRenderedContent(
    content: String,
    style: LabelResolvedStyle,
    numberOfLines: Int,
    lineBreakMode: NSLineBreakMode
  ) {
    self.renderedText = content
    self.style = style
    self.numberOfLines = numberOfLines
    self.lineBreakMode = lineBreakMode
    self.appliedParagraphAlignment = resolvedParagraphAlignment
    self.appliedLayoutDirection = userInterfaceLayoutDirection
    self.isSingleLineFastPath = numberOfLines == 1 && !containsLineBreak(content)
    self.multilineAttributedText = nil
    self.cachedCTLine = nil
    self.cachedTruncatedLine = nil
    self.cachedTruncatedWidth = -1
    markContentDirty()
  }

  var usesSingleLineFastPath: Bool {
    isSingleLineFastPath
  }

  private func invalidateTruncatedLine() {
    cachedTruncatedLine = nil
    cachedTruncatedWidth = -1
  }

  private func ensureSingleLineCTLine() -> CTLine? {
    if let cachedCTLine {
      return cachedCTLine
    }
    guard !renderedText.isEmpty, let style else {
      return nil
    }
    guard let cfAttr = CFAttributedStringCreate(
      kCFAllocatorDefault,
      renderedText as CFString,
      style.coreTextAttributes
    ) else {
      return nil
    }
    let line = CTLineCreateWithAttributedString(cfAttr)
    var ascent: CGFloat = 0
    var descent: CGFloat = 0
    var leading: CGFloat = 0
    let width = CGFloat(CTLineGetTypographicBounds(line, &ascent, &descent, &leading))
    cachedCTLine = line
    cachedLineWidth = width
    cachedLineAscent = ascent
    cachedLineDescent = descent
    cachedLineLeading = leading
    return line
  }

  private func resolvedSingleLineToDraw(maxWidth: CGFloat, style: LabelResolvedStyle, baseLine: CTLine) -> (CTLine, CGFloat)? {
    if cachedLineWidth > maxWidth + 0.01 && lineBreakMode == .byTruncatingTail {
      if cachedTruncatedWidth == maxWidth {
        guard let truncated = cachedTruncatedLine else { return nil }
        return (truncated, cachedTruncatedDrawWidth)
      }
      let truncated = CTLineCreateTruncatedLine(baseLine, Double(maxWidth), .end, style.ellipsisLine())
      cachedTruncatedLine = truncated
      cachedTruncatedWidth = maxWidth
      guard let truncated else {
        cachedTruncatedDrawWidth = 0
        return nil
      }
      let tw = CGFloat(CTLineGetTypographicBounds(truncated, nil, nil, nil))
      cachedTruncatedDrawWidth = tw
      return (truncated, tw)
    }
    return (baseLine, cachedLineWidth)
  }

  private func ensureMultilineAttributedText() -> NSAttributedString? {
    if let multilineAttributedText {
      return multilineAttributedText
    }
    guard !renderedText.isEmpty, let style else {
      return nil
    }
    let built = NSAttributedString(string: renderedText, attributes: style.textKitAttributes)
    multilineAttributedText = built
    return built
  }

  override func isAccessibilityElement() -> Bool {
    guard !isHidden else { return false }
    if isAccessibilityButton {
      return true
    }
    // Text inside a button is the button's label, as an NSButton's title is, not an element of its own. Text inside
    // a control, a text input, a scroll view or a list stays its own, even when a button holds those.
    var ancestor = superview
    while let view = ancestor {
      if (view as? FlippedView)?.isAccessibilityButton == true {
        return false
      }
      if FlippedView.isAccessibilityContainerBoundary(view) {
        return true
      }
      ancestor = view.superview
    }
    return true
  }

  override func accessibilityRole() -> NSAccessibility.Role? {
    return isAccessibilityButton ? .button : .staticText
  }

  override func accessibilityValue() -> Any? {
    return text ?? ""
  }

  override func accessibilityLabel() -> String? {
    return text
  }

  override func setFrameSize(_ newSize: NSSize) {
    let changed = frame.size != newSize
    super.setFrameSize(newSize)
    if changed {
      invalidateTruncatedLine()
      markContentDirty()
    }
  }

  override var userInterfaceLayoutDirection: NSUserInterfaceLayoutDirection {
    get { super.userInterfaceLayoutDirection }
    set {
      let previous = super.userInterfaceLayoutDirection
      super.userInterfaceLayoutDirection = newValue
      if newValue != previous {
        appliedParagraphAlignment = resolvedParagraphAlignment
        appliedLayoutDirection = newValue
        if !renderedText.isEmpty {
          markContentDirty()
        }
      }
    }
  }

  override func layout() {
    super.layout()
    let alignment = resolvedParagraphAlignment
    let direction = userInterfaceLayoutDirection
    if alignment != appliedParagraphAlignment || direction != appliedLayoutDirection {
      appliedParagraphAlignment = alignment
      appliedLayoutDirection = direction
      if !renderedText.isEmpty {
        markContentDirty()
      }
    }
  }

  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    if !renderedText.isEmpty {
      markContentDirty()
    }
  }

  override func viewDidChangeBackingProperties() {
    super.viewDidChangeBackingProperties()
    let scale = currentBackingScale()
    let colorSpace = currentColorSpace()
    if (scale != uploadedScale || !Self.colorSpacesMatch(uploadedColorSpace, colorSpace)) && !renderedText.isEmpty {
      needsDisplay = true
    }
  }

  override func viewDidUnhide() {
    super.viewDidUnhide()
    guard window != nil, !renderedText.isEmpty else { return }
    if deferredScrollView != nil || needsLayerUpload {
      if visibleRect.isEmpty, let scrollView = findDeferringScrollView() {
        scrollView.registerDeferredLabel(self)
      } else {
        deferredScrollView?.unregisterDeferredLabel(self)
        needsDisplay = true
      }
    }
  }

  override func viewDidMoveToSuperview() {
    super.viewDidMoveToSuperview()
    if let scrollView = deferredScrollView,
       superview == nil || !isDescendant(of: scrollView.contentView) {
      scrollView.unregisterDeferredLabel(self)
    }
    if window != nil, !needsDisplay, !renderedText.isEmpty, needsLayerUpload {
      needsDisplay = true
    }
  }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    if window == nil {
      deferredScrollView?.unregisterDeferredLabel(self)
    } else if !needsDisplay, !renderedText.isEmpty, needsLayerUpload {
      needsDisplay = true
    }
  }

  @inline(__always)
  private static func colorSpacesMatch(_ lhs: CGColorSpace?, _ rhs: CGColorSpace) -> Bool {
    guard let lhs else { return false }
    return lhs === rhs || lhs == rhs
  }

  private var needsLayerUpload: Bool {
    uploadedVersion != contentVersion
      || uploadedBoundsSize != bounds.size
      || uploadedScale != currentBackingScale()
      || !Self.colorSpacesMatch(uploadedColorSpace, currentColorSpace())
      || uploadedAlignment != resolvedParagraphAlignment
      || uploadedLayoutDirection != userInterfaceLayoutDirection
  }

  @inline(__always)
  private static func hasNonIdentityTransform(_ view: NSView, checkActiveAnimations: Bool) -> Bool {
    if let transformable = view as? any TransformableView {
      if !transformable.nitroTransform.isIdentity {
        return true
      }
      if checkActiveAnimations, let layer = view.layer {
        return NitroAnimationRegistry.hasActiveAnimation(on: layer, keyPath: "transform")
      }
      return false
    }
    if view is NSClipView {
      return false
    }
    if let layer = view.layer {
      if !CATransform3DIsIdentity(layer.transform) {
        return true
      }
      if checkActiveAnimations {
        return NitroAnimationRegistry.hasActiveAnimation(on: layer, keyPath: "transform")
      }
    }
    return false
  }

  /// Returns the innermost enclosing `NitroScrollView` whose `contentView.bounds` currently clips
  /// this label, or `nil` if no `NitroScrollView` clips it or if `self` / an ancestor below that
  /// scroll view's `contentView` has a non-identity transform (or active transform animation),
  /// because `NSView.visibleRect` ignores `CALayer.transform`.
  func findDeferringScrollView() -> NitroScrollView? {
    let localBounds = bounds
    guard localBounds.width > 0, localBounds.height > 0 else { return nil }
    let checkActiveAnimations = NitroAnimationRegistry.hasAnyActiveAnimations
    var sawTransform = false
    var previous: NSView?
    var cursor: NSView? = self
    while let node = cursor {
      if let scrollView = node as? NitroScrollView, previous === scrollView.contentView {
        if sawTransform {
          return nil
        }
        let clipView = scrollView.contentView
        if !convert(localBounds, to: clipView).intersects(clipView.bounds) {
          return scrollView
        }
      }
      if !sawTransform && Self.hasNonIdentityTransform(node, checkActiveAnimations: checkActiveAnimations) {
        sawTransform = true
      }
      previous = node
      cursor = node.superview
    }
    return nil
  }

  private func currentBackingScale() -> CGFloat {
    return max(1, window?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor ?? 2)
  }

  private func currentColorSpace() -> CGColorSpace {
    return window?.colorSpace?.cgColorSpace ?? srgbColorSpace
  }

  /// Measures text content inside `availableSize`.
  /// Matches UIKit's `UILabel.sizeThatFits(_:)`: Starlight handles `contentInsets` outside `measure`.
  func sizeThatFits(_ availableSize: CGSize) -> CGSize {
    guard !renderedText.isEmpty, let style else {
      return .zero
    }
    if isSingleLineFastPath {
      guard ensureSingleLineCTLine() != nil else {
        return .zero
      }
      let rawHeight = style.lineHeight ?? max(style.defaultLineHeight, cachedLineAscent + cachedLineDescent + cachedLineLeading)
      return CGSize(width: ceil(cachedLineWidth), height: ceil(rawHeight))
    }
    guard let attributed = ensureMultilineAttributedText() else {
      return .zero
    }
    let textKit = SharedMultilineTextKit.shared
    textKit.load(
      attributedText: attributed,
      alignment: resolvedParagraphAlignment,
      numberOfLines: numberOfLines,
      lineBreakMode: lineBreakMode
    )
    let containerWidth = availableSize.width.isFinite
      ? max(0, availableSize.width)
      : CGFloat.greatestFiniteMagnitude
    let containerHeight = availableSize.height.isFinite
      ? max(0, availableSize.height)
      : CGFloat.greatestFiniteMagnitude
    textKit.container.size = CGSize(width: containerWidth, height: containerHeight)
    textKit.layoutManager.ensureLayout(for: textKit.container)
    let used = textKit.layoutManager.usedRect(for: textKit.container)
    return CGSize(width: ceil(used.width), height: ceil(used.height))
  }

  /// The number of lines the text takes inside the label's padding at its current width, up to `numberOfLines`.
  /// Zero for empty text and before the label has a width. Like Android, the label's height does not cut the
  /// count short, so the one-line path and the TextKit path agree.
  func countLines() -> Int {
    guard !renderedText.isEmpty else { return 0 }
    let contentRect = currentContentRect()
    guard contentRect.width > 0 else { return 0 }
    if isSingleLineFastPath {
      return ensureSingleLineCTLine() == nil ? 0 : 1
    }
    guard let attributed = ensureMultilineAttributedText() else { return 0 }
    let textKit = SharedMultilineTextKit.shared
    textKit.load(
      attributedText: attributed,
      alignment: resolvedParagraphAlignment,
      numberOfLines: numberOfLines,
      lineBreakMode: lineBreakMode
    )
    textKit.container.size = CGSize(width: contentRect.width, height: CGFloat.greatestFiniteMagnitude)
    textKit.layoutManager.ensureLayout(for: textKit.container)
    let glyphRange = textKit.layoutManager.glyphRange(for: textKit.container)
    var lines = 0
    textKit.layoutManager.enumerateLineFragments(forGlyphRange: glyphRange) { _, _, _, _, _ in
      lines += 1
    }
    return lines
  }

  /// Reports whether the most recent drawing layout truncated any glyphs.
  var isTruncatedInCurrentLayout: Bool {
    guard !renderedText.isEmpty else { return false }
    let contentRect = currentContentRect()
    guard contentRect.width > 0, contentRect.height > 0 else { return false }
    if isSingleLineFastPath {
      guard ensureSingleLineCTLine() != nil else { return false }
      return cachedLineWidth > contentRect.width + 0.01
    }
    guard let attributed = ensureMultilineAttributedText() else { return false }
    let textKit = SharedMultilineTextKit.shared
    textKit.load(
      attributedText: attributed,
      alignment: resolvedParagraphAlignment,
      numberOfLines: numberOfLines,
      lineBreakMode: lineBreakMode
    )
    textKit.container.size = contentRect.size
    textKit.layoutManager.ensureLayout(for: textKit.container)
    let glyphRange = textKit.layoutManager.glyphRange(for: textKit.container)
    if glyphRange.length < textKit.layoutManager.numberOfGlyphs {
      return true
    }
    if glyphRange.length > 0 {
      let truncated = textKit.layoutManager.truncatedGlyphRange(inLineFragmentForGlyphAt: glyphRange.upperBound - 1)
      if truncated.location != NSNotFound && truncated.length > 0 {
        return true
      }
    }
    return false
  }

  private func currentContentRect() -> NSRect {
    return NSRect(
      x: bounds.minX + contentInsets.left,
      y: bounds.minY + contentInsets.top,
      width: max(0, bounds.width - contentInsets.left - contentInsets.right),
      height: max(0, bounds.height - contentInsets.top - contentInsets.bottom)
    )
  }

  private var hasZeroInsets: Bool {
    contentInsets.top == 0 && contentInsets.left == 0 && contentInsets.bottom == 0 && contentInsets.right == 0
  }

  override func updateLayer() {
    let scale = currentBackingScale()
    let colorSpace = currentColorSpace()
    let size = bounds.size
    let alignment = resolvedParagraphAlignment
    let layoutDirection = userInterfaceLayoutDirection
    if uploadedVersion == contentVersion
      && uploadedBoundsSize == size
      && uploadedScale == scale
      && Self.colorSpacesMatch(uploadedColorSpace, colorSpace)
      && uploadedAlignment == alignment
      && uploadedLayoutDirection == layoutDirection {
      return
    }

    let contentRect = currentContentRect()
    guard !renderedText.isEmpty, contentRect.width > 0, contentRect.height > 0 else {
      deferredScrollView?.unregisterDeferredLabel(self)
      uploadedVersion = contentVersion
      uploadedBoundsSize = size
      uploadedScale = scale
      uploadedColorSpace = colorSpace
      uploadedAlignment = alignment
      uploadedLayoutDirection = layoutDirection
      if let layer = self.layer, layer.contents != nil {
        NitroAnimationContext.performWithoutImplicitAnimations {
          layer.contents = nil
        }
      }
      return
    }

    // Avoid eagerly rasterizing offscreen or hidden labels.
    // - Hidden labels leave `uploadedVersion` stale and re-evaluate in `viewDidUnhide()`.
    // - Zero `alphaValue` does not empty `visibleRect` in AppKit, so transparent labels in the
    //   viewport rasterize normally.
    // - `findDeferringScrollView()` returns `nil` when `self` or an ancestor below the clipping
    //   `contentView` has a non-identity `layer.transform` (or active transform animation), since
    //   `visibleRect` ignores layer transforms. Presentation-layer spring overshoot of an animated
    //   frame whose model rect remains outside the clip view is not exempted so batch offscreen
    //   layout animations stay deferred.
    if window != nil, visibleRect.isEmpty {
      if isHiddenOrHasHiddenAncestor {
        deferredScrollView?.unregisterDeferredLabel(self)
        return
      }
      if let scrollView = findDeferringScrollView() {
        scrollView.registerDeferredLabel(self)
        return
      }
    }
    deferredScrollView?.unregisterDeferredLabel(self)

    let layer = ensureLayer()
    appliedParagraphAlignment = alignment
    appliedLayoutDirection = layoutDirection

    // Single-line fast path: rasterize only the tight glyph width instead of the full view width
    // when there are no content insets, and position via layer.contentsGravity at native scale.
    if isSingleLineFastPath, let style, let baseLine = ensureSingleLineCTLine() {
      guard let (lineToDraw, drawWidth) = resolvedSingleLineToDraw(
        maxWidth: contentRect.width,
        style: style,
        baseLine: baseLine
      ) else {
        uploadedVersion = contentVersion
        uploadedBoundsSize = size
        uploadedScale = scale
        uploadedColorSpace = colorSpace
        uploadedAlignment = alignment
        uploadedLayoutDirection = layoutDirection
        NitroAnimationContext.performWithoutImplicitAnimations {
          layer.contents = nil
        }
        return
      }

      let useTight = hasZeroInsets && drawWidth > 0 && drawWidth <= contentRect.width
      let bitmapWidthPt = useTight ? min(contentRect.width, ceil(drawWidth)) : size.width
      let bitmapHeightPt = size.height
      let pixelW = Int(ceil(bitmapWidthPt * scale))
      let pixelH = Int(ceil(bitmapHeightPt * scale))
      guard pixelW > 0, pixelH > 0,
            let ctx = CGContext(
              data: nil,
              width: pixelW,
              height: pixelH,
              bitsPerComponent: 8,
              bytesPerRow: pixelW * 4,
              space: colorSpace,
              bitmapInfo: labelBitmapInfo
            ) else {
        return
      }
      configureTextContext(ctx)
      ctx.scaleBy(x: scale, y: scale)
      // CALayer.contents always maps CGImage row 0 to the visual top edge, so flip bitmap coordinates
      // into top-down view space before drawing with a flipped textMatrix.
      ctx.translateBy(x: 0, y: bitmapHeightPt)
      ctx.scaleBy(x: 1, y: -1)

      let gravity: CALayerContentsGravity
      let drawX: CGFloat
      if useTight {
        switch alignment {
        case .right:
          gravity = .right
          drawX = bitmapWidthPt - drawWidth
        case .center:
          gravity = .center
          drawX = (bitmapWidthPt - drawWidth) / 2
        case .natural:
          if layoutDirection == .rightToLeft {
            gravity = .right
            drawX = bitmapWidthPt - drawWidth
          } else {
            gravity = .left
            drawX = 0
          }
        default:
          gravity = .left
          drawX = 0
        }
      } else {
        gravity = .resize
        switch alignment {
        case .right:
          drawX = contentRect.maxX - drawWidth
        case .center:
          drawX = contentRect.minX + (contentRect.width - drawWidth) / 2
        case .natural:
          drawX = layoutDirection == .rightToLeft
            ? contentRect.maxX - drawWidth
            : contentRect.minX
        default:
          drawX = contentRect.minX
        }
        ctx.clip(to: contentRect)
      }

      let rawHeight = max(style.defaultLineHeight, cachedLineAscent + cachedLineDescent + cachedLineLeading)
      let verticalOffset = max(0, (contentRect.height - rawHeight) / 2)
      let baselineY = (useTight ? 0 : contentRect.minY) + verticalOffset + max(style.font.ascender, cachedLineAscent)
      ctx.textMatrix = CGAffineTransform(scaleX: 1, y: -1)
      ctx.textPosition = CGPoint(x: drawX, y: baselineY)
      CTLineDraw(lineToDraw, ctx)

      let image = ctx.makeImage()
      uploadedVersion = contentVersion
      uploadedBoundsSize = size
      uploadedScale = scale
      uploadedColorSpace = colorSpace
      uploadedAlignment = alignment
      uploadedLayoutDirection = layoutDirection
      NitroAnimationContext.performWithoutImplicitAnimations {
        layer.contentsScale = scale
        layer.contentsGravity = gravity
        layer.contents = image
      }
      return
    }

    // Multi-line fallback using the shared scratch TextKit stack.
    let pixelW = Int(ceil(size.width * scale))
    let pixelH = Int(ceil(size.height * scale))
    guard pixelW > 0, pixelH > 0,
          let ctx = CGContext(
            data: nil,
            width: pixelW,
            height: pixelH,
            bitsPerComponent: 8,
            bytesPerRow: pixelW * 4,
            space: colorSpace,
            bitmapInfo: labelBitmapInfo
          ) else {
      return
    }
    configureTextContext(ctx)
    ctx.scaleBy(x: scale, y: scale)
    ctx.translateBy(x: 0, y: size.height)
    ctx.scaleBy(x: 1, y: -1)
    let nsContext = NSGraphicsContext(cgContext: ctx, flipped: true)
    let previous = NSGraphicsContext.current
    NSGraphicsContext.current = nsContext
    drawMultilineText(in: contentRect, alignment: alignment)
    NSGraphicsContext.current = previous

    let image = ctx.makeImage()
    uploadedVersion = contentVersion
    uploadedBoundsSize = size
    uploadedScale = scale
    uploadedColorSpace = colorSpace
    uploadedAlignment = alignment
    uploadedLayoutDirection = layoutDirection
    NitroAnimationContext.performWithoutImplicitAnimations {
      layer.contentsScale = scale
      layer.contentsGravity = .resize
      layer.contents = image
    }
  }

  /// Renders the label content directly into the current flipped `NSGraphicsContext` (used by `HybridMaskedView`).
  func drawContentIgnoringDirtyRect() {
    guard !renderedText.isEmpty else { return }
    let contentRect = currentContentRect()
    guard contentRect.width > 0, contentRect.height > 0 else { return }
    let alignment = resolvedParagraphAlignment
    appliedParagraphAlignment = alignment

    if isSingleLineFastPath, let style, let baseLine = ensureSingleLineCTLine() {
      guard let cgContext = NSGraphicsContext.current?.cgContext,
            let (lineToDraw, drawWidth) = resolvedSingleLineToDraw(
              maxWidth: contentRect.width,
              style: style,
              baseLine: baseLine
            ) else {
        return
      }
      let x: CGFloat
      switch alignment {
      case .right:
        x = contentRect.maxX - drawWidth
      case .center:
        x = contentRect.minX + (contentRect.width - drawWidth) / 2
      case .natural:
        x = userInterfaceLayoutDirection == .rightToLeft
          ? contentRect.maxX - drawWidth
          : contentRect.minX
      default:
        x = contentRect.minX
      }
      let rawHeight = max(style.defaultLineHeight, cachedLineAscent + cachedLineDescent + cachedLineLeading)
      let verticalOffset = max(0, (contentRect.height - rawHeight) / 2)
      let baselineY = contentRect.minY + verticalOffset + max(style.font.ascender, cachedLineAscent)
      cgContext.saveGState()
      cgContext.clip(to: contentRect)
      cgContext.textMatrix = CGAffineTransform(scaleX: 1, y: -1)
      cgContext.textPosition = CGPoint(x: x, y: baselineY)
      CTLineDraw(lineToDraw, cgContext)
      cgContext.restoreGState()
      return
    }

    drawMultilineText(in: contentRect, alignment: alignment)
  }

  private func drawMultilineText(in contentRect: NSRect, alignment: NSTextAlignment) {
    guard let attributed = ensureMultilineAttributedText() else { return }
    let textKit = SharedMultilineTextKit.shared
    textKit.load(
      attributedText: attributed,
      alignment: alignment,
      numberOfLines: numberOfLines,
      lineBreakMode: lineBreakMode
    )
    textKit.container.size = contentRect.size
    textKit.layoutManager.ensureLayout(for: textKit.container)
    let glyphRange = textKit.layoutManager.glyphRange(for: textKit.container)
    guard glyphRange.length > 0 else { return }
    let used = textKit.layoutManager.usedRect(for: textKit.container)
    let verticalOffset = max(0, (contentRect.height - used.height) / 2)
    let origin = NSPoint(x: contentRect.minX, y: contentRect.minY + verticalOffset)
    textKit.layoutManager.drawBackground(forGlyphRange: glyphRange, at: origin)
    textKit.layoutManager.drawGlyphs(forGlyphRange: glyphRange, at: origin)
  }
}
