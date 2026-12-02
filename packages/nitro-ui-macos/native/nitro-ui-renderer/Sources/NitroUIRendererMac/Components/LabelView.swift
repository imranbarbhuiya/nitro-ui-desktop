internal import AppKit
internal import Foundation

final class LabelView: FlippedView {
  private let textStorage = NSTextStorage()
  private let layoutManager = NSLayoutManager()
  private let textContainer = NSTextContainer(size: .zero)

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
      textContainer.maximumNumberOfLines = numberOfLines
      needsDisplay = true
    }
  }

  var lineBreakMode: NSLineBreakMode = .byTruncatingTail {
    didSet {
      textContainer.lineBreakMode = lineBreakMode
      needsDisplay = true
    }
  }

  var attributedText: NSAttributedString = NSAttributedString() {
    didSet {
      textStorage.setAttributedString(attributedText)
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
    textContainer.lineFragmentPadding = 0
    textContainer.maximumNumberOfLines = 0
    textContainer.lineBreakMode = .byTruncatingTail
    layoutManager.addTextContainer(textContainer)
    textStorage.addLayoutManager(layoutManager)
  }

  override func accessibilityRole() -> NSAccessibility.Role? {
    return .staticText
  }

  override func accessibilityValue() -> Any? {
    return text
  }

  override func accessibilityLabel() -> String? {
    return text
  }

  override func setFrameSize(_ newSize: NSSize) {
    super.setFrameSize(newSize)
    needsDisplay = true
  }

  func sizeThatFits(_ availableSize: CGSize) -> CGSize {
    let horizontalInsets = contentInsets.left + contentInsets.right
    let verticalInsets = contentInsets.top + contentInsets.bottom
    guard textStorage.length > 0 else {
      return CGSize(width: horizontalInsets, height: verticalInsets)
    }
    let containerWidth = availableSize.width.isFinite
      ? max(0, availableSize.width - horizontalInsets)
      : CGFloat.greatestFiniteMagnitude
    let containerHeight = availableSize.height.isFinite
      ? max(0, availableSize.height - verticalInsets)
      : CGFloat.greatestFiniteMagnitude
    textContainer.size = CGSize(width: containerWidth, height: containerHeight)
    layoutManager.ensureLayout(for: textContainer)
    let used = layoutManager.usedRect(for: textContainer)
    return CGSize(
      width: ceil(used.width) + horizontalInsets,
      height: ceil(used.height) + verticalInsets
    )
  }

  override func draw(_ dirtyRect: NSRect) {
    super.draw(dirtyRect)
    guard textStorage.length > 0 else { return }
    let contentRect = NSRect(
      x: bounds.minX + contentInsets.left,
      y: bounds.minY + contentInsets.top,
      width: max(0, bounds.width - contentInsets.left - contentInsets.right),
      height: max(0, bounds.height - contentInsets.top - contentInsets.bottom)
    )
    guard contentRect.width > 0, contentRect.height > 0 else { return }
    textContainer.size = contentRect.size
    layoutManager.ensureLayout(for: textContainer)
    let glyphRange = layoutManager.glyphRange(for: textContainer)
    guard glyphRange.length > 0 else { return }
    let used = layoutManager.usedRect(for: textContainer)
    let verticalOffset = max(0, (contentRect.height - used.height) / 2)
    let origin = NSPoint(x: contentRect.minX, y: contentRect.minY + verticalOffset)
    layoutManager.drawBackground(forGlyphRange: glyphRange, at: origin)
    layoutManager.drawGlyphs(forGlyphRange: glyphRange, at: origin)
  }
}
