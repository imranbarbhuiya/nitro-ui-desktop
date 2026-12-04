internal import AppKit
internal import CoreText
internal import Foundation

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
      needsDisplay = true
    }
  }

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    // Match UILabel: labels do not intercept pointer clicks unless gesture recognizers are attached.
    isUserInteractionEnabled = false
    layerContentsRedrawPolicy = .onSetNeedsDisplay
    if #available(macOS 14.0, *) {
      clipsToBounds = true
    }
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
    self.isSingleLineFastPath = numberOfLines == 1 && !containsLineBreak(content)
    self.multilineAttributedText = nil
    self.cachedCTLine = nil
    self.cachedTruncatedLine = nil
    self.cachedTruncatedWidth = -1
    needsDisplay = true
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
    return !isHidden
  }

  override func accessibilityRole() -> NSAccessibility.Role? {
    return nitroAccessibilityRole ?? .staticText
  }

  override func accessibilityValue() -> Any? {
    return text ?? ""
  }

  override func accessibilityLabel() -> String? {
    return nitroAccessibilityLabel ?? text
  }

  override func setFrameSize(_ newSize: NSSize) {
    let changed = frame.size != newSize
    super.setFrameSize(newSize)
    if changed {
      invalidateTruncatedLine()
      needsDisplay = true
    }
  }

  override func layout() {
    super.layout()
    let alignment = resolvedParagraphAlignment
    if alignment != appliedParagraphAlignment {
      appliedParagraphAlignment = alignment
      if !renderedText.isEmpty {
        needsDisplay = true
      }
    }
  }

  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    if !renderedText.isEmpty {
      needsDisplay = true
    }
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

  override func draw(_ dirtyRect: NSRect) {
    guard !renderedText.isEmpty else { return }
    let contentRect = currentContentRect()
    guard contentRect.width > 0, contentRect.height > 0 else { return }
    guard dirtyRect.intersects(contentRect) else { return }
    drawText(in: contentRect)
  }

  /// Renders the label content directly into the current flipped `NSGraphicsContext` (used by `HybridMaskedView`).
  func drawContentIgnoringDirtyRect() {
    guard !renderedText.isEmpty else { return }
    let contentRect = currentContentRect()
    guard contentRect.width > 0, contentRect.height > 0 else { return }
    drawText(in: contentRect)
  }

  private func drawText(in contentRect: NSRect) {
    let alignment = resolvedParagraphAlignment
    appliedParagraphAlignment = alignment

    if isSingleLineFastPath, let style, let baseLine = ensureSingleLineCTLine() {
      guard let cgContext = NSGraphicsContext.current?.cgContext else { return }
      let lineToDraw: CTLine
      let drawWidth: CGFloat
      if cachedLineWidth > contentRect.width + 0.01 && lineBreakMode == .byTruncatingTail {
        if cachedTruncatedWidth == contentRect.width {
          guard let truncated = cachedTruncatedLine else { return }
          lineToDraw = truncated
          drawWidth = cachedTruncatedDrawWidth
        } else {
          let truncated = CTLineCreateTruncatedLine(
            baseLine,
            Double(contentRect.width),
            .end,
            style.ellipsisLine()
          )
          cachedTruncatedLine = truncated
          cachedTruncatedWidth = contentRect.width
          guard let truncated else {
            cachedTruncatedDrawWidth = 0
            return
          }
          let tw = CGFloat(CTLineGetTypographicBounds(truncated, nil, nil, nil))
          cachedTruncatedDrawWidth = tw
          lineToDraw = truncated
          drawWidth = tw
        }
      } else {
        lineToDraw = baseLine
        drawWidth = cachedLineWidth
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
