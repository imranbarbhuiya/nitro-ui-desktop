internal import AppKit
internal import Foundation
internal import NitroLayout
internal import NitroModules

final class NitroTextEditorView: NSTextView {
  let isMultiline: Bool
  var onBeforeTextChange: ((NSRange, String) -> Bool)?
  var onStateChanged: (() -> Void)?

  init(frame frameRect: NSRect, textContainer: NSTextContainer?, multiline: Bool) {
    self.isMultiline = multiline
    super.init(frame: frameRect, textContainer: textContainer)
    allowsUndo = true
    isRichText = false
    importsGraphics = false
    isAutomaticQuoteSubstitutionEnabled = false
    isAutomaticDashSubstitutionEnabled = false
    isAutomaticTextReplacementEnabled = false
    drawsBackground = false
    font = .systemFont(ofSize: 17)
    textColor = .labelColor
    insertionPointColor = .labelColor
    textContainerInset = .zero
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func acceptsFirstMouse(for event: NSEvent?) -> Bool {
    return true
  }

  override func accessibilityRole() -> NSAccessibility.Role? {
    return isMultiline ? .textArea : .textField
  }

  override func accessibilityLabel() -> String? {
    if let explicit = super.accessibilityLabel(), !explicit.isEmpty {
      return explicit
    }
    return accessibilityPlaceholderValue()
  }

  override func isAccessibilityEnabled() -> Bool {
    let hostEnabled = (enclosingScrollView?.superview as? NitroTextInputHostView)?.isUserInteractionEnabled ?? true
    return isEditable && hostEnabled
  }

  override func doCommand(by selector: Selector) {
    if selector == #selector(NSResponder.insertTab(_:)) {
      if focusSiblingTextInput(forward: true) {
        return
      }
    } else if selector == #selector(NSResponder.insertBacktab(_:)) {
      if focusSiblingTextInput(forward: false) {
        return
      }
    } else if selector == #selector(NSResponder.insertNewline(_:))
      || selector == #selector(NSResponder.insertNewlineIgnoringFieldEditor(_:))
      || selector == #selector(NSResponder.insertLineBreak(_:)) {
      if !isMultiline {
        // Single-line inputs submit/complete without inserting a newline.
        return
      }
    }
    super.doCommand(by: selector)
  }

  override func setMarkedText(_ string: Any, selectedRange: NSRange, replacementRange: NSRange) {
    super.setMarkedText(string, selectedRange: selectedRange, replacementRange: replacementRange)
    onStateChanged?()
  }

  override func unmarkText() {
    super.unmarkText()
    onStateChanged?()
  }

  override func insertText(_ string: Any, replacementRange: NSRange) {
    if !isMultiline {
      let raw: String
      if let attr = string as? NSAttributedString {
        raw = attr.string
      } else if let str = string as? String {
        raw = str
      } else {
        raw = ""
      }
      if let line = Self.joinedLines(of: raw) {
        super.insertText(line, replacementRange: replacementRange)
        return
      }
    }
    super.insertText(string, replacementRange: replacementRange)
  }

  /// Paste, drops and Services put their text in here.
  override func readSelection(from pboard: NSPasteboard, type: NSPasteboard.PasteboardType) -> Bool {
    if !isMultiline, let line = pboard.string(forType: .string).flatMap(Self.joinedLines) {
      insertText(line, replacementRange: selectedRange())
      return true
    }
    return super.readSelection(from: pboard, type: type)
  }

  /// `text` with a space for each line break, or `nil` when it has none.
  private static func joinedLines(of text: String) -> String? {
    // Compares unicode scalars: "\r\n" is a single `Character`, equal to neither of the two.
    guard text.unicodeScalars.contains(where: { $0 == "\n" || $0 == "\r" }) else { return nil }
    return text.replacingOccurrences(of: "\r\n", with: " ")
      .replacingOccurrences(of: "\n", with: " ")
      .replacingOccurrences(of: "\r", with: " ")
  }

  @objc func undo(_ sender: Any?) {
    undoManager?.undo()
  }

  @objc func redo(_ sender: Any?) {
    undoManager?.redo()
  }

  override func validateMenuItem(_ menuItem: NSMenuItem) -> Bool {
    if menuItem.action == #selector(NitroTextEditorView.undo(_:)) {
      return undoManager?.canUndo ?? false
    }
    if menuItem.action == #selector(NitroTextEditorView.redo(_:)) {
      return undoManager?.canRedo ?? false
    }
    return super.validateMenuItem(menuItem)
  }

  private func focusSiblingTextInput(forward: Bool) -> Bool {
    let includePressables = NSApp.isFullKeyboardAccessEnabled
    if NitroKeyboardFocusRing.moveFocus(from: self, forward: forward, includePressables: includePressables) {
      return true
    }
    if !includePressables {
      return NitroKeyboardFocusRing.moveFocus(from: self, forward: forward, includePressables: true)
    }
    return false
  }
}

/// Placeholder text drawn over the editor. It takes no clicks, so a click on it lands on the editor
/// and the window makes the editor first responder.
private final class NitroTextInputPlaceholderField: NSTextField {
  override func hitTest(_ point: NSPoint) -> NSView? {
    return nil
  }
}

final class NitroTextInputHostView: FlippedView, NSTextViewDelegate {
  let multiline: Bool
  let scrollView: NSScrollView
  let editorView: NitroTextEditorView
  private let placeholderField: NitroTextInputPlaceholderField

  var onBeforeTextChange: ((NSRange, String) -> Bool)? {
    get { editorView.onBeforeTextChange }
    set { editorView.onBeforeTextChange = newValue }
  }

  private var onChange: (() -> Void)?
  private let textUndoManager = UndoManager()
  /// Measures text off screen, reused across layout passes.
  private let measuringStorage = NSTextStorage()
  private let measuringLayoutManager = NSLayoutManager()
  private let measuringContainer = NSTextContainer()

  var contentInsets: NSEdgeInsets = NSEdgeInsets() {
    didSet {
      guard contentInsets.top != oldValue.top
        || contentInsets.left != oldValue.left
        || contentInsets.bottom != oldValue.bottom
        || contentInsets.right != oldValue.right
      else { return }
      needsLayout = true
      layoutChildren()
    }
  }

  var placeholder: String? {
    didSet {
      placeholderField.stringValue = placeholder ?? ""
      editorView.setAccessibilityPlaceholderValue(placeholder)
      updatePlaceholderVisibility()
    }
  }

  var inputText: String {
    get { editorView.string }
    set {
      editorView.string = newValue
      clearUndo()
      updatePlaceholderVisibility()
      layoutChildren()
    }
  }

  var currentSelectedRange: TextRange? {
    let range = editorView.selectedRange()
    guard range.location != NSNotFound else { return nil }
    return TextRange(start: Double(range.location), end: Double(range.location + range.length))
  }

  var currentMarkedRange: TextRange? {
    guard editorView.hasMarkedText() else { return nil }
    let range = editorView.markedRange()
    guard range.location != NSNotFound, range.length > 0 else { return nil }
    return TextRange(start: Double(range.location), end: Double(range.location + range.length))
  }

  var isFocused: Bool {
    guard let window else { return false }
    return window.firstResponder === editorView
  }

  init(multiline: Bool) {
    self.multiline = multiline

    let textStorage = NSTextStorage()
    let layoutManager = NSLayoutManager()
    let textContainer = NSTextContainer(
      containerSize: CGSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
    )
    textContainer.lineFragmentPadding = 0
    textContainer.widthTracksTextView = multiline
    layoutManager.addTextContainer(textContainer)
    textStorage.addLayoutManager(layoutManager)

    let editor = NitroTextEditorView(frame: .zero, textContainer: textContainer, multiline: multiline)
    editor.isHorizontallyResizable = !multiline
    editor.isVerticallyResizable = multiline
    editor.minSize = NSSize(width: 0, height: 0)
    editor.maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
    self.editorView = editor

    let scroll = NSScrollView(frame: .zero)
    scroll.drawsBackground = false
    scroll.borderType = .noBorder
    scroll.hasVerticalScroller = multiline
    scroll.hasHorizontalScroller = false
    scroll.autohidesScrollers = true
    scroll.documentView = editor
    self.scrollView = scroll

    let placeholderField = NitroTextInputPlaceholderField(labelWithString: "")
    placeholderField.font = editor.font
    placeholderField.textColor = .placeholderTextColor
    placeholderField.drawsBackground = false
    placeholderField.isBezeled = false
    placeholderField.isEditable = false
    placeholderField.isSelectable = false
    placeholderField.lineBreakMode = multiline ? .byWordWrapping : .byTruncatingTail
    placeholderField.maximumNumberOfLines = multiline ? 0 : 1
    self.placeholderField = placeholderField

    super.init(frame: .zero)

    measuringContainer.lineFragmentPadding = 0
    measuringContainer.maximumNumberOfLines = multiline ? 0 : 1
    measuringLayoutManager.addTextContainer(measuringContainer)
    measuringStorage.addLayoutManager(measuringLayoutManager)

    ensureLayer().masksToBounds = true
    addSubview(scroll)
    addSubview(placeholderField)

    editor.delegate = self
    if multiline {
      NotificationCenter.default.addObserver(
        self,
        selector: #selector(preferredScrollerStyleDidChange),
        name: NSScroller.preferredScrollerStyleDidChangeNotification,
        object: nil
      )
    }
    editor.onStateChanged = { [weak self] in
      self?.updatePlaceholderVisibility()
      self?.layoutChildren()
      self?.onChange?()
    }
    updatePlaceholderVisibility()
  }

  /// The scroll view adopts the new scroller style itself; the editor width follows its clip view.
  @objc private func preferredScrollerStyleDidChange() {
    needsLayout = true
  }

  func undoManager(for view: NSTextView) -> UndoManager? {
    return textUndoManager
  }

  /// Recorded edits hold ranges of the previous text, so undoing them would change the wrong characters.
  private func clearUndo() {
    editorView.breakUndoCoalescing()
    if textUndoManager.isUndoing || textUndoManager.isRedoing {
      DispatchQueue.main.async { [weak self] in
        self?.textUndoManager.removeAllActions()
      }
    } else {
      textUndoManager.removeAllActions()
    }
  }

  func observeChanges(_ listener: @escaping () -> Void) {
    onChange = listener
  }

  func updatePlaceholderVisibility() {
    let hasContent = !editorView.string.isEmpty || editorView.hasMarkedText()
    placeholderField.isHidden = hasContent || (placeholder?.isEmpty ?? true)
  }

  func focus() -> Bool {
    guard isUserInteractionEnabled, let window else { return false }
    return window.makeFirstResponder(editorView)
  }

  func blur() -> Bool {
    guard let window else { return true }
    if window.firstResponder === editorView {
      window.makeFirstResponder(nil)
    }
    return window.firstResponder !== editorView
  }

  func setSelection(start: Int, end: Int) {
    let utf16Count = editorView.string.utf16.count
    let clampedStart = max(0, min(start, utf16Count))
    let clampedEnd = max(clampedStart, min(end, utf16Count))
    editorView.setSelectedRange(NSRange(location: clampedStart, length: clampedEnd - clampedStart))
  }

  override func setFrameSize(_ newSize: NSSize) {
    super.setFrameSize(newSize)
    layoutChildren()
  }

  override func layout() {
    super.layout()
    layoutChildren()
  }

  override func mouseDown(with event: NSEvent) {
    if isUserInteractionEnabled {
      _ = focus()
    }
    super.mouseDown(with: event)
  }

  private func layoutChildren() {
    let contentRect = NSRect(
      x: contentInsets.left,
      y: contentInsets.top,
      width: max(0, bounds.width - contentInsets.left - contentInsets.right),
      height: max(0, bounds.height - contentInsets.top - contentInsets.bottom)
    )
    let lineHeight = ceil(editorView.layoutManager?.defaultLineHeight(for: editorView.font ?? .systemFont(ofSize: 17)) ?? 20)
    if multiline {
      scrollView.frame = contentRect
      // Legacy scrollers (the "Always" scroll bar setting) take width from the clip view.
      let width = max(1, scrollView.contentSize.width)
      editorView.textContainer?.containerSize = CGSize(width: width, height: CGFloat.greatestFiniteMagnitude)
      if editorView.frame.width != width {
        editorView.frame.size.width = width
      }
      if editorView.frame.height < contentRect.height {
        editorView.frame.size.height = contentRect.height
      }
      placeholderField.frame = NSRect(
        x: contentRect.minX,
        y: contentRect.minY,
        width: contentRect.width,
        height: min(contentRect.height, max(lineHeight, placeholderField.sizeThatFits(contentRect.size).height))
      )
    } else {
      let verticalOffset = max(0, floor((contentRect.height - lineHeight) / 2))
      let lineRect = NSRect(
        x: contentRect.minX,
        y: contentRect.minY + verticalOffset,
        width: contentRect.width,
        height: min(contentRect.height, lineHeight)
      )
      scrollView.frame = lineRect
      let font = editorView.font ?? .systemFont(ofSize: 17)
      let measuredTextWidth = ceil((editorView.string as NSString).size(withAttributes: [.font: font]).width) + 12
      let targetWidth = max(contentRect.width, measuredTextWidth)
      editorView.textContainer?.containerSize = CGSize(
        width: CGFloat.greatestFiniteMagnitude,
        height: CGFloat.greatestFiniteMagnitude
      )
      editorView.minSize = NSSize(width: contentRect.width, height: lineRect.height)
      editorView.maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: lineRect.height)
      let targetFrame = NSRect(x: 0, y: 0, width: targetWidth, height: lineRect.height)
      if editorView.frame != targetFrame {
        editorView.frame = targetFrame
      }
      placeholderField.frame = lineRect
    }
  }

  func sizeThatFits(_ availableSize: CGSize) -> CGSize {
    let font = editorView.font ?? .systemFont(ofSize: 17)
    let defaultLineHeight = ceil(editorView.layoutManager?.defaultLineHeight(for: font) ?? 20)
    let sampleText = editorView.string.isEmpty ? (placeholder ?? "") : editorView.string
    if sampleText.isEmpty {
      return CGSize(width: 0, height: defaultLineHeight)
    }
    let containerWidth: CGFloat
    if multiline && availableSize.width.isFinite {
      containerWidth = max(0, availableSize.width)
    } else {
      containerWidth = CGFloat.greatestFiniteMagnitude
    }
    measuringContainer.size = CGSize(width: containerWidth, height: CGFloat.greatestFiniteMagnitude)
    measuringStorage.setAttributedString(NSAttributedString(string: sampleText, attributes: [.font: font]))
    measuringLayoutManager.ensureLayout(for: measuringContainer)
    let used = measuringLayoutManager.usedRect(for: measuringContainer)
    return CGSize(width: ceil(used.width), height: max(defaultLineHeight, ceil(used.height)))
  }

  func makeMeasuredLayoutNode() -> LayoutNode {
    return LayoutNode(measure: { [weak self] width, widthMode, height, heightMode in
      guard let self else { return NLSize(width: 0, height: 0) }
      let availableWidth = widthMode == NLMeasureUndefined ? CGFloat.greatestFiniteMagnitude : CGFloat(width)
      let availableHeight = heightMode == NLMeasureUndefined ? CGFloat.greatestFiniteMagnitude : CGFloat(height)
      let measured = self.sizeThatFits(CGSize(width: availableWidth, height: availableHeight))
      return NLSize(
        width: clampMeasured(Float(measured.width), constraint: width, mode: widthMode),
        height: clampMeasured(Float(measured.height), constraint: height, mode: heightMode)
      )
    })
  }

  // MARK: - NSTextViewDelegate

  func textView(
    _ textView: NSTextView,
    shouldChangeTextIn affectedCharRange: NSRange,
    replacementString: String?
  ) -> Bool {
    guard let replacementString else { return true }
    return onBeforeTextChange?(affectedCharRange, replacementString) ?? true
  }

  func textDidChange(_ notification: Notification) {
    updatePlaceholderVisibility()
    layoutChildren()
    onChange?()
  }

  func textViewDidChangeSelection(_ notification: Notification) {
    onChange?()
  }
}
