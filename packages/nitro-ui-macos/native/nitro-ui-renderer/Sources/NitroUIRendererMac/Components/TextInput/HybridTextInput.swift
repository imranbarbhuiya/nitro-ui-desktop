internal import AppKit
internal import Foundation
internal import NitroModules

final class HybridTextInput: HybridTextInputSpec {
  typealias AllowedChildrenType = Never

  let view: NitroTextInputHostView
  let layoutNode: LayoutNode
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []
  let multiline: Bool

  private var pendingText: String?
  private var compositionStartText: String?
  private var beforeTextChange: (any Callback<TextInputEdit, String>)?
  private var isApplyingText = false
  private var lastChange: TextInputChange
  private var listeners: [UUID: any Callback<TextInputChange, Void>] = [:]
  private var layoutListeners: [UUID: any Callback<(), Void>] = [:]
  private var selectionListeners: [UUID: any Callback<TextInputChange, Void>] = [:]

  init(multiline: Bool) throws {
    let hostView = NitroTextInputHostView(multiline: multiline)
    self.view = hostView
    self.multiline = multiline
    self.layoutNode = hostView.makeMeasuredLayoutNode()
    self.lastChange = Self.getChange(for: hostView)
    try super.init()
    hostView.onBeforeTextChange = { [weak self] range, replacement in
      return self?.shouldChangeText(in: range, replacement: replacement) ?? true
    }
    hostView.observeChanges { [weak self] in
      self?.didChange()
    }
  }

  var text: String {
    return view.inputText
  }

  var selectedTextRange: TextRange? {
    return view.currentSelectedRange
  }

  var markedTextRange: TextRange? {
    return view.currentMarkedRange
  }

  var placeholder: String? {
    get { return view.placeholder }
    set {
      guard view.placeholder != newValue else { return }
      view.placeholder = newValue
      contentSizeChanged()
    }
  }

  var isFocused: Bool {
    return view.isFocused
  }

  func setText(text: String) throws {
    if self.text == text {
      pendingText = nil
      return
    }
    if view.currentMarkedRange != nil {
      pendingText = text
      return
    }
    pendingText = nil
    compositionStartText = nil
    replaceText(text: text)
    lastChange = Self.getChange(for: view)
    contentSizeChanged()
  }

  func setOnBeforeTextChange(callback: (any Callback<TextInputEdit, String>)?) throws {
    beforeTextChange = callback
  }

  private func replaceText(text: String, caretOffset: Int? = nil) {
    isApplyingText = true
    defer { isApplyingText = false }

    let currentSelection = view.currentSelectedRange
    let startOffset = caretOffset ?? currentSelection.map { Int($0.start) }
    let endOffset = caretOffset ?? currentSelection.map { Int($0.end) }
    view.inputText = text
    if let startOffset, let endOffset {
      view.setSelection(start: startOffset, end: endOffset)
    }
    view.updatePlaceholderVisibility()
  }

  private func acceptedText(text: String, proposedText: String) -> String {
    guard let beforeTextChange else { return proposedText }
    let edit = TextInputEdit(text: text, proposedText: proposedText)
    do {
      return try beforeTextChange.callSync(edit)
    } catch {
      UIErrorHandler.report(error)
      return text
    }
  }

  private func shouldChangeText(in range: NSRange, replacement: String) -> Bool {
    guard isApplyingText == false, view.currentMarkedRange == nil, beforeTextChange != nil else {
      return true
    }
    let currentText = text
    let nativeText = currentText as NSString
    let safeLocation = max(0, min(range.location, nativeText.length))
    let safeLength = max(0, min(range.length, nativeText.length - safeLocation))
    let safeRange = NSRange(location: safeLocation, length: safeLength)
    let proposedText = nativeText.replacingCharacters(in: safeRange, with: replacement)
    let accepted = acceptedText(text: currentText, proposedText: proposedText)
    if accepted == proposedText { return true }
    if accepted == currentText { return false }

    let lengthChange = accepted.utf16.count - proposedText.utf16.count
    let editEnd = safeRange.location + replacement.utf16.count
    let caretOffset = max(0, editEnd + lengthChange)
    replaceText(text: accepted, caretOffset: caretOffset)
    didChange()
    return false
  }

  private func finishCompositionIfNeeded(previousText: String) {
    if view.currentMarkedRange != nil {
      if compositionStartText == nil {
        compositionStartText = previousText
      }
      return
    }
    guard let compositionStartText else { return }
    self.compositionStartText = nil
    let proposedText = text
    guard proposedText != compositionStartText else { return }
    let accepted = acceptedText(text: compositionStartText, proposedText: proposedText)
    if accepted != proposedText {
      replaceText(text: accepted)
    }
  }

  func focus() throws -> Bool {
    return view.focus()
  }

  func blur() throws -> Bool {
    return view.blur()
  }

  func setFrame(frame: Frame) throws {
    view.contentInsets = layoutNode.contentInsets
    applyAnimatedFrame(NSRect(x: frame.x, y: frame.y, width: frame.width, height: frame.height))
  }

  func addOnTextChangedListener(
    listener: any Callback<TextInputChange, Void>
  ) throws -> ListenerSubscription {
    let id = UUID()
    listeners[id] = listener
    return ListenerSubscription(remove: .native { [weak self] in
      self?.listeners.removeValue(forKey: id)
    })
  }

  func addOnLayoutInvalidatedListener(
    listener: any Callback<(), Void>
  ) throws -> ListenerSubscription {
    let id = UUID()
    layoutListeners[id] = listener
    return ListenerSubscription(remove: .native { [weak self] in
      self?.layoutListeners.removeValue(forKey: id)
    })
  }

  func addOnSelectionChangedListener(
    listener: any Callback<TextInputChange, Void>
  ) throws -> ListenerSubscription {
    let id = UUID()
    selectionListeners[id] = listener
    return ListenerSubscription(remove: .native { [weak self] in
      self?.selectionListeners.removeValue(forKey: id)
    })
  }

  private func contentSizeChanged() {
    invalidateLayout()
    let currentListeners = Array(layoutListeners.values)
    for listener in currentListeners {
      do {
        try listener.callSync()
      } catch {
        UIErrorHandler.report(error)
      }
    }
  }

  private static func getChange(for view: NitroTextInputHostView) -> TextInputChange {
    return TextInputChange(
      text: view.inputText,
      selectedTextRange: view.currentSelectedRange,
      markedTextRange: view.currentMarkedRange
    )
  }

  private func didChange() {
    guard isApplyingText == false else { return }
    finishCompositionIfNeeded(previousText: lastChange.text)
    view.updatePlaceholderVisibility()
    let change = Self.getChange(for: view)
    let previousChange = lastChange
    guard change != previousChange else { return }
    lastChange = change
    let markedTextChanged = change.markedTextRange != previousChange.markedTextRange
    if change.text != previousChange.text || markedTextChanged {
      emit(change, to: listeners)
    }
    if change.selectedTextRange != previousChange.selectedTextRange || markedTextChanged {
      emit(change, to: selectionListeners)
    }
    if change.text != previousChange.text {
      contentSizeChanged()
    }
    if view.currentMarkedRange == nil, pendingText != nil {
      DispatchQueue.main.async { [weak self] in
        // The next composition may have started, and then the text waits for its end. A `setText` since then replaced it.
        guard let self, let pendingText = self.pendingText, self.view.currentMarkedRange == nil else { return }
        do {
          try self.setText(text: pendingText)
        } catch {
          UIErrorHandler.report(error)
        }
      }
    }
  }

  private func emit(_ change: TextInputChange, to listeners: [UUID: any Callback<TextInputChange, Void>]) {
    let currentListeners = Array(listeners.values)
    for listener in currentListeners {
      do {
        try listener.callSync(change)
      } catch {
        UIErrorHandler.report(error)
      }
    }
  }
}
