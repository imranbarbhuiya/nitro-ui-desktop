internal import AppKit
internal import Foundation

final class LabelView: FlippedView {
  // Drawing TextKit stack — never mutated during layout measurement.
  private let drawTextStorage = NSTextStorage()
  private let drawLayoutManager = NSLayoutManager()
  private let drawTextContainer = NSTextContainer(size: .zero)

  // Dedicated scratch TextKit stack used exclusively by `sizeThatFits(_:)`.
  private let measureTextStorage = NSTextStorage()
  private let measureLayoutManager = NSLayoutManager()
  private let measureTextContainer = NSTextContainer(size: .zero)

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

  var numberOfLines: Int = 0 {
    didSet {
      drawTextContainer.maximumNumberOfLines = numberOfLines
      measureTextContainer.maximumNumberOfLines = numberOfLines
      needsDisplay = true
    }
  }

  var lineBreakMode: NSLineBreakMode = .byTruncatingTail {
    didSet {
      drawTextContainer.lineBreakMode = lineBreakMode
      measureTextContainer.lineBreakMode = lineBreakMode
      needsDisplay = true
    }
  }

  var attributedText: NSAttributedString = NSAttributedString() {
    didSet {
      appliedParagraphAlignment = resolvedParagraphAlignment
      drawTextStorage.setAttributedString(attributedText)
      measureTextStorage.setAttributedString(attributedText)
      needsDisplay = true
    }
  }

  var contentInsets: NSEdgeInsets = NSEdgeInsets() {
    didSet {
      guard contentInsets.top != oldValue.top
        || contentInsets.left != oldValue.left
        || contentInsets.bottom != oldValue.bottom
        || contentInsets.right != oldValue.right
      else { return }
      needsDisplay = true
    }
  }

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    // Match UILabel: labels do not intercept pointer clicks unless gesture recognizers are attached.
    isUserInteractionEnabled = false

    for (storage, layoutManager, container) in [
      (drawTextStorage, drawLayoutManager, drawTextContainer),
      (measureTextStorage, measureLayoutManager, measureTextContainer),
    ] {
      container.lineFragmentPadding = 0
      container.maximumNumberOfLines = 0
      container.lineBreakMode = .byTruncatingTail
      layoutManager.addTextContainer(container)
      storage.addLayoutManager(layoutManager)
    }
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
    super.setFrameSize(newSize)
    needsDisplay = true
  }

  override func layout() {
    super.layout()
    syncParagraphAlignmentIfNeeded()
  }

  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    needsDisplay = true
  }

  private func syncParagraphAlignmentIfNeeded() {
    let alignment = resolvedParagraphAlignment
    guard alignment != appliedParagraphAlignment, drawTextStorage.length > 0 else {
      return
    }
    appliedParagraphAlignment = alignment
    let fullRange = NSRange(location: 0, length: drawTextStorage.length)
    for storage in [drawTextStorage, measureTextStorage] {
      storage.beginEditing()
      storage.enumerateAttribute(.paragraphStyle, in: fullRange) { value, range, _ in
        let mutable = (value as? NSParagraphStyle)?.mutableCopy() as? NSMutableParagraphStyle
          ?? NSMutableParagraphStyle()
        mutable.alignment = alignment
        storage.addAttribute(.paragraphStyle, value: mutable, range: range)
      }
      storage.endEditing()
    }
    needsDisplay = true
  }

  /// Measures text content inside `availableSize` without mutating the drawing container.
  /// Matches UIKit's `UILabel.sizeThatFits(_:)`: Starlight handles `contentInsets` outside `measure`.
  func sizeThatFits(_ availableSize: CGSize) -> CGSize {
    syncParagraphAlignmentIfNeeded()
    guard measureTextStorage.length > 0 else {
      return .zero
    }
    let containerWidth = availableSize.width.isFinite
      ? max(0, availableSize.width)
      : CGFloat.greatestFiniteMagnitude
    let containerHeight = availableSize.height.isFinite
      ? max(0, availableSize.height)
      : CGFloat.greatestFiniteMagnitude
    measureTextContainer.size = CGSize(width: containerWidth, height: containerHeight)
    measureLayoutManager.ensureLayout(for: measureTextContainer)
    let used = measureLayoutManager.usedRect(for: measureTextContainer)
    return CGSize(width: ceil(used.width), height: ceil(used.height))
  }

  /// Reports whether the most recent drawing layout truncated any glyphs.
  var isTruncatedInCurrentLayout: Bool {
    guard drawTextStorage.length > 0 else { return false }
    let contentRect = currentContentRect()
    guard contentRect.width > 0, contentRect.height > 0 else { return false }
    drawTextContainer.size = contentRect.size
    drawLayoutManager.ensureLayout(for: drawTextContainer)
    let glyphRange = drawLayoutManager.glyphRange(for: drawTextContainer)
    if glyphRange.length < drawLayoutManager.numberOfGlyphs {
      return true
    }
    if glyphRange.length > 0 {
      let truncated = drawLayoutManager.truncatedGlyphRange(inLineFragmentForGlyphAt: glyphRange.upperBound - 1)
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
    super.draw(dirtyRect)
    syncParagraphAlignmentIfNeeded()
    guard drawTextStorage.length > 0 else { return }
    let contentRect = currentContentRect()
    guard contentRect.width > 0, contentRect.height > 0 else { return }
    drawTextContainer.size = contentRect.size
    drawLayoutManager.ensureLayout(for: drawTextContainer)
    let glyphRange = drawLayoutManager.glyphRange(for: drawTextContainer)
    guard glyphRange.length > 0 else { return }
    let used = drawLayoutManager.usedRect(for: drawTextContainer)
    let verticalOffset = max(0, (contentRect.height - used.height) / 2)
    let origin = NSPoint(x: contentRect.minX, y: contentRect.minY + verticalOffset)
    drawLayoutManager.drawBackground(forGlyphRange: glyphRange, at: origin)
    drawLayoutManager.drawGlyphs(forGlyphRange: glyphRange, at: origin)
  }
}
