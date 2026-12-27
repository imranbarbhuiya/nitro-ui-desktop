internal import AppKit
internal import Foundation
internal import NitroLayout
internal import NitroModules

private struct LabelStyleKey: Hashable {
  let rgba: UInt32
  let fontSizeBits: UInt64
  let fontWeightRaw: Int32
  let fontName: String?
  let lineHeightBits: UInt64?
  let alignmentRaw: Int
  let isSingleLine: Bool
  let breakModeRaw: UInt
}

enum LabelStyleCache {
  // The AppKit renderer accesses the label style cache on the main thread.
  nonisolated(unsafe) private static var entries: [LabelStyleKey: LabelResolvedStyle] = [:]
  private static let maxEntries = 128

  static func invalidate(fontName: String) {
    entries = entries.filter { $0.key.fontName != fontName }
  }

  static func resolve(
    rgba: UInt32,
    fontSize: Double,
    fontWeight: FontWeight,
    fontName: String?,
    lineHeight: Double?,
    alignment: NSTextAlignment,
    isSingleLine: Bool,
    containerBreakMode: NSLineBreakMode,
    label: HybridLabel
  ) throws -> LabelResolvedStyle {
    let key = LabelStyleKey(
      rgba: rgba,
      fontSizeBits: fontSize.bitPattern,
      fontWeightRaw: fontWeight.rawValue,
      fontName: fontName,
      lineHeightBits: lineHeight?.bitPattern,
      alignmentRaw: alignment.rawValue,
      isSingleLine: isSingleLine,
      breakModeRaw: containerBreakMode.rawValue
    )
    if let cached = entries[key] {
      return cached
    }
    let resolvedFont: NSFont
    let loadedFont = try fontName.flatMap { try AssetFonts.load(name: $0, size: CGFloat(fontSize), label: label) }
    if let loadedFont {
      resolvedFont = loadedFont
    } else {
      resolvedFont = NSFont.systemFont(ofSize: CGFloat(fontSize), weight: fontWeight.toNSFontWeight())
    }
    let textColor = NSColor(rgba: rgba)
    let paragraph = NSMutableParagraphStyle()
    paragraph.alignment = alignment
    // Multi-line TextKit requires word wrapping on the paragraph style so lines wrap up to
    // `maximumNumberOfLines` and only the final visible line truncates via `textContainer.lineBreakMode`.
    paragraph.lineBreakMode = isSingleLine ? containerBreakMode : .byWordWrapping
    let cgLineHeight: CGFloat?
    if let lineHeight {
      let lh = CGFloat(lineHeight)
      paragraph.minimumLineHeight = lh
      paragraph.maximumLineHeight = lh
      cgLineHeight = lh
    } else {
      cgLineHeight = nil
    }
    let built = LabelResolvedStyle(
      font: resolvedFont,
      color: textColor,
      lineHeight: cgLineHeight,
      paragraphStyle: paragraph
    )
    // The system font stands in for a font that is still downloading, so this style isn't the final one.
    if fontName != nil && loadedFont == nil { return built }
    if entries.count >= maxEntries {
      entries.removeAll(keepingCapacity: true)
    }
    entries[key] = built
    return built
  }
}

private final class LabelMeasureState {
  private struct Entry {
    let width: Float
    let widthMode: NLConstraintMode
    let height: Float
    let heightMode: NLConstraintMode
    var returnedWidth: Float
    var returnedHeight: Float

    @inline(__always)
    func matchesConstraint(width: Float, widthMode: NLConstraintMode, height: Float, heightMode: NLConstraintMode) -> Bool {
      let sameW = self.widthMode == widthMode && (widthMode == NLMeasureUndefined || self.width == width)
      let sameH = self.heightMode == heightMode && (heightMode == NLMeasureUndefined || self.height == height)
      return sameW && sameH
    }

    @inline(__always)
    func matchesSize(width: Float, height: Float) -> Bool {
      clampMeasured(width, constraint: self.width, mode: widthMode) == returnedWidth
        && clampMeasured(height, constraint: self.height, mode: heightMode) == returnedHeight
    }
  }

  private static let maxExtraEntries = 3
  // Inline first entry avoids a heap array allocation on the common single-constraint path.
  private var first: Entry?
  private var extra: [Entry]?
  private var hasOverflowed = false

  func reset() {
    first = nil
    extra?.removeAll(keepingCapacity: true)
    hasOverflowed = false
  }

  func record(
    width: Float,
    widthMode: NLConstraintMode,
    height: Float,
    heightMode: NLConstraintMode,
    returnedWidth: Float,
    returnedHeight: Float
  ) {
    guard !hasOverflowed else { return }
    if var existingFirst = first {
      if existingFirst.matchesConstraint(width: width, widthMode: widthMode, height: height, heightMode: heightMode) {
        existingFirst.returnedWidth = returnedWidth
        existingFirst.returnedHeight = returnedHeight
        first = existingFirst
        return
      }
      if var list = extra {
        for index in list.indices {
          if list[index].matchesConstraint(width: width, widthMode: widthMode, height: height, heightMode: heightMode) {
            list[index].returnedWidth = returnedWidth
            list[index].returnedHeight = returnedHeight
            extra = list
            return
          }
        }
        if list.count >= Self.maxExtraEntries {
          hasOverflowed = true
          first = nil
          extra = nil
          return
        }
        list.append(
          Entry(
            width: width,
            widthMode: widthMode,
            height: height,
            heightMode: heightMode,
            returnedWidth: returnedWidth,
            returnedHeight: returnedHeight
          )
        )
        extra = list
      } else {
        extra = [
          Entry(
            width: width,
            widthMode: widthMode,
            height: height,
            heightMode: heightMode,
            returnedWidth: returnedWidth,
            returnedHeight: returnedHeight
          )
        ]
      }
      return
    }
    first = Entry(
      width: width,
      widthMode: widthMode,
      height: height,
      heightMode: heightMode,
      returnedWidth: returnedWidth,
      returnedHeight: returnedHeight
    )
  }

  var canMatch: Bool {
    !hasOverflowed && first != nil
  }

  func matchesAll(singleLineSize: CGSize) -> Bool {
    guard !hasOverflowed, let first else { return false }
    let w = Float(singleLineSize.width)
    let h = Float(singleLineSize.height)
    guard first.matchesSize(width: w, height: h) else { return false }
    if let extra {
      for entry in extra {
        if !entry.matchesSize(width: w, height: h) {
          return false
        }
      }
    }
    return true
  }
}

/// Applies a Starlight measure constraint to a measured length.
func clampMeasured(_ value: Float, constraint: Float, mode: NLConstraintMode) -> Float {
  if mode == NLMeasureExactly {
    return constraint
  }
  if mode == NLMeasureAtMost {
    return min(value, constraint)
  }
  return value
}

final class HybridLabel: HybridLabelSpec {
  typealias AllowedChildrenType = Never

  let view: LabelView
  let layoutNode: LayoutNode
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private let measureState = LabelMeasureState()
  private var needsTextUpdate = true
  private var needsStyleUpdate = true
  private var cachedStyle: LabelResolvedStyle?
  private var cachedStyleAlignment: NSTextAlignment = .natural
  private var cachedLines: Int = 0
  private var cachedBreakMode: NSLineBreakMode = .byTruncatingTail

  /// The iOS renderer the label was created with. AppKit draws every label with `LabelView`, which already
  /// shapes a one-line label once with Core Text, so this only keeps the `core-text` line limit check.
  let iosRenderer: IOSTextRenderer

  init(iosRenderer: IOSTextRenderer?) throws {
    self.iosRenderer = iosRenderer ?? .label
    let label = LabelView()
    view = label
    let state = measureState

    layoutNode = LayoutNode(measure: { width, widthMode, height, heightMode in
      let availableWidth = widthMode == NLMeasureUndefined
        ? CGFloat.greatestFiniteMagnitude
        : CGFloat(width)
      let availableHeight = heightMode == NLMeasureUndefined
        ? CGFloat.greatestFiniteMagnitude
        : CGFloat(height)
      let availableSize = CGSize(width: availableWidth, height: availableHeight)
      let measuredSize = label.sizeThatFits(availableSize)
      let measuredWidth = clampMeasured(Float(measuredSize.width), constraint: width, mode: widthMode)
      let measuredHeight = clampMeasured(Float(measuredSize.height), constraint: height, mode: heightMode)

      state.record(
        width: width,
        widthMode: widthMode,
        height: height,
        heightMode: heightMode,
        returnedWidth: measuredWidth,
        returnedHeight: measuredHeight
      )

      return NLSize(width: measuredWidth, height: measuredHeight)
    })
    try super.init()
  }

  func setFrame(frame: Frame) throws {
    view.contentInsets = layoutNode.contentInsets
    applyAnimatedFrame(NSRect(x: frame.x, y: frame.y, width: frame.width, height: frame.height))
  }

  var text: String? {
    get { view.text }
    set {
      guard view.text != newValue else { return }
      view.text = newValue
      needsTextUpdate = true
    }
  }

  var color: Double = 0x000000ff {
    didSet {
      guard color != oldValue else { return }
      needsStyleUpdate = true
      needsTextUpdate = true
    }
  }
  var fontSize: Double = 17 {
    didSet {
      guard fontSize != oldValue else { return }
      needsStyleUpdate = true
      needsTextUpdate = true
    }
  }
  var fontWeight: FontWeight = .regular {
    didSet {
      guard fontWeight != oldValue else { return }
      needsStyleUpdate = true
      needsTextUpdate = true
    }
  }
  var font: String? {
    didSet {
      guard font != oldValue else { return }
      needsStyleUpdate = true
      needsTextUpdate = true
    }
  }
  var lineHeight: Double? {
    didSet {
      guard lineHeight != oldValue else { return }
      needsStyleUpdate = true
      needsTextUpdate = true
    }
  }
  var textAlign: TextAlignment? {
    get { view.paragraphAlignment }
    set {
      guard view.paragraphAlignment != newValue else { return }
      view.paragraphAlignment = newValue
      needsStyleUpdate = true
      needsTextUpdate = true
    }
  }
  var numberOfLines: Double = 0 {
    didSet {
      guard numberOfLines != oldValue else { return }
      needsStyleUpdate = true
      needsTextUpdate = true
    }
  }
  var ellipsizeMode: EllipsizeMode = .tail {
    didSet {
      guard ellipsizeMode != oldValue else { return }
      needsStyleUpdate = true
      needsTextUpdate = true
    }
  }

  /// Shows the downloaded font and lays the text out again, or reports why the font never arrived.
  func fontSettled() {
    needsStyleUpdate = true
    needsTextUpdate = true
    do {
      try afterUpdate()
    } catch {
      UIErrorHandler.reportAssetFailure(error)
    }
    invalidateLayout()
  }

  var lineCount: Double { Double(view.countLines()) }

  func afterUpdate() throws {
    guard needsTextUpdate else { return }

    let styleChanged = needsStyleUpdate || cachedStyle == nil || cachedStyleAlignment != view.resolvedParagraphAlignment
    let style: LabelResolvedStyle
    let lines: Int
    let containerBreakMode: NSLineBreakMode

    if styleChanged {
      guard fontSize.isFinite && fontSize > 0 else {
        throw RuntimeError("fontSize must be a positive, finite number.")
      }
      guard let validatedLines = Int(exactly: numberOfLines), validatedLines >= 0 else {
        throw RuntimeError("numberOfLines must be a nonnegative integer.")
      }
      // iOS draws a `core-text` label as a single line and throws for another limit, so a Mac build does too.
      if iosRenderer == .coreText {
        guard validatedLines == 1 else {
          throw RuntimeError("iosRenderer \"core-text\" draws a single line. Set numberOfLines to 1 or use the \"label\" renderer.")
        }
      }
      guard let rgba = UInt32(exactly: color) else {
        throw RuntimeError("Text color must be an integer in 0xRRGGBBAA format.")
      }
      if let lineHeight {
        guard lineHeight.isFinite && lineHeight > 0 else {
          throw RuntimeError("lineHeight must be a positive, finite number.")
        }
      }

      let alignment = view.resolvedParagraphAlignment
      let breakMode: NSLineBreakMode = ellipsizeMode == .tail ? .byTruncatingTail : .byClipping
      style = try LabelStyleCache.resolve(
        rgba: rgba,
        fontSize: fontSize,
        fontWeight: fontWeight,
        fontName: font,
        lineHeight: lineHeight,
        alignment: alignment,
        isSingleLine: validatedLines == 1,
        containerBreakMode: breakMode,
        label: self
      )
      cachedStyle = style
      cachedStyleAlignment = alignment
      cachedLines = validatedLines
      cachedBreakMode = breakMode
      lines = validatedLines
      containerBreakMode = breakMode
      needsStyleUpdate = false
    } else {
      style = cachedStyle!
      lines = cachedLines
      containerBreakMode = cachedBreakMode
    }

    let content = text ?? ""
    view.applyRenderedContent(
      content: content,
      style: style,
      numberOfLines: lines,
      lineBreakMode: containerBreakMode
    )
    needsTextUpdate = false
    NitroMaskedView.invalidateMask(containing: view)

    // When only single-line text changed and the measured size under every constraint cached
    // since the last `markDirty()` is identical (for example a fixed-width counter or stretched
    // list label), skip marking the Starlight tree dirty. `sizeThatFits` caches the CTLine reused
    // by `updateLayer()`. `applyRenderedContent` already incremented `contentVersion` and set
    // `needsDisplay = true`, so the label still redraws.
    if !styleChanged && view.usesSingleLineFastPath && measureState.canMatch {
      let nextSize = view.sizeThatFits(CGSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude))
      if measureState.matchesAll(singleLineSize: nextSize) {
        return
      }
    }

    measureState.reset()
    layoutNode.markDirty()
  }
}
