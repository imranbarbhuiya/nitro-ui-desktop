internal import AppKit
internal import Foundation
internal import NitroLayout
internal import NitroModules

final class HybridLabel: HybridLabelSpec {
  typealias AllowedChildrenType = Never

  let view: LabelView
  let layoutNode: LayoutNode
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  override init() throws {
    let label = LabelView()
    view = label

    layoutNode = LayoutNode(measure: { width, widthMode, height, heightMode in
      let availableWidth = widthMode == NLMeasureUndefined
        ? CGFloat.greatestFiniteMagnitude
        : CGFloat(width)
      let availableHeight = heightMode == NLMeasureUndefined
        ? CGFloat.greatestFiniteMagnitude
        : CGFloat(height)
      let availableSize = CGSize(width: availableWidth, height: availableHeight)
      let measuredSize = label.sizeThatFits(availableSize)
      var measuredWidth = Float(measuredSize.width)
      var measuredHeight = Float(measuredSize.height)

      if widthMode == NLMeasureExactly {
        measuredWidth = width
      } else if widthMode == NLMeasureAtMost {
        measuredWidth = min(measuredWidth, width)
      }

      if heightMode == NLMeasureExactly {
        measuredHeight = height
      } else if heightMode == NLMeasureAtMost {
        measuredHeight = min(measuredHeight, height)
      }

      return NLSize(width: measuredWidth, height: measuredHeight)
    })
    try super.init()
  }

  func setFrame(frame: Frame) throws {
    view.contentInsets = layoutNode.contentInsets
    NitroAnimationContext.performWithoutImplicitAnimations {
      self.view.frame = NSRect(x: frame.x, y: frame.y, width: frame.width, height: frame.height)
      self.view.applyNitroTransform()
    }
  }

  private var needsTextUpdate = true

  var text: String? {
    get { view.text }
    set {
      guard view.text != newValue else { return }
      view.text = newValue
      needsTextUpdate = true
      NLMarkDirty(layoutNode.ref)
    }
  }

  var color: Double = 0x000000ff { didSet { needsTextUpdate = true } }
  var fontSize: Double = 17 { didSet { needsTextUpdate = true } }
  var fontWeight: FontWeight = .regular { didSet { needsTextUpdate = true } }
  var font: String? { didSet { needsTextUpdate = true } }
  var lineHeight: Double? { didSet { needsTextUpdate = true } }
  var textAlign: TextAlignment? {
    get { view.paragraphAlignment }
    set {
      view.paragraphAlignment = newValue
      needsTextUpdate = true
    }
  }
  var numberOfLines: Double = 0 { didSet { needsTextUpdate = true } }
  var ellipsizeMode: EllipsizeMode = .tail { didSet { needsTextUpdate = true } }

  func afterUpdate() throws {
    guard needsTextUpdate else { return }
    guard fontSize.isFinite && fontSize > 0 else {
      throw RuntimeError("fontSize must be a positive, finite number.")
    }
    guard let lines = Int(exactly: numberOfLines), lines >= 0 else {
      throw RuntimeError("numberOfLines must be a nonnegative integer.")
    }
    guard let rgba = UInt32(exactly: color) else {
      throw RuntimeError("Text color must be an integer in 0xRRGGBBAA format.")
    }
    if let lineHeight {
      guard lineHeight.isFinite && lineHeight > 0 else {
        throw RuntimeError("lineHeight must be a positive, finite number.")
      }
    }

    let resolvedFont: NSFont
    if let font {
      guard let named = NSFont(name: font, size: CGFloat(fontSize)) else {
        throw RuntimeError("Custom font '\(font)' is not available on macOS yet.")
      }
      resolvedFont = named
    } else {
      resolvedFont = NSFont.systemFont(ofSize: CGFloat(fontSize), weight: fontWeight.toNSFontWeight())
    }

    let textColor = NSColor(rgba: rgba)
    let paragraph = NSMutableParagraphStyle()
    paragraph.alignment = view.resolvedParagraphAlignment
    let containerBreakMode: NSLineBreakMode = ellipsizeMode == .tail ? .byTruncatingTail : .byClipping
    // Multi-line TextKit requires word wrapping on the paragraph style so lines wrap up to
    // `maximumNumberOfLines` and only the final visible line truncates via `textContainer.lineBreakMode`.
    paragraph.lineBreakMode = lines == 1 ? containerBreakMode : .byWordWrapping
    if let lineHeight {
      paragraph.minimumLineHeight = CGFloat(lineHeight)
      paragraph.maximumLineHeight = CGFloat(lineHeight)
    }

    let attributes: [NSAttributedString.Key: Any] = [
      .font: resolvedFont,
      .foregroundColor: textColor,
      .paragraphStyle: paragraph,
    ]
    let content = text ?? ""
    view.numberOfLines = lines
    view.lineBreakMode = containerBreakMode
    view.attributedText = NSAttributedString(string: content, attributes: attributes)
    NLMarkDirty(layoutNode.ref)
    needsTextUpdate = false
  }
}
