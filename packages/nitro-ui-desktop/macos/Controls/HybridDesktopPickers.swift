internal import AppKit
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer

// MARK: - PopUpButton (`NSPopUpButton`)

final class HybridDesktopPopUpButton: HybridNativeDesktopPopUpButtonSpec {
  typealias AllowedChildrenType = Never

  let view: DesktopControlHostView<NSPopUpButton>
  let layoutNode: LayoutNode
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private let popUp: NSPopUpButton
  private let actionProxy = ControlActionProxy()
  private var onSelectListener: (any Callback<(String, Double), Void>)?
  private var stateGeneration: UInt64 = 0

  var options: [SelectOption] = [] {
    didSet {
      rebuildMenu()
    }
  }

  var selectedId: String? = nil {
    didSet {
      stateGeneration &+= 1
      applySelection()
    }
  }

  var placeholder: String? = nil {
    didSet {
      if pullsDown {
        rebuildMenu()
      }
    }
  }

  var pullsDown: Bool = false {
    didSet {
      guard pullsDown != oldValue else { return }
      popUp.pullsDown = pullsDown
      rebuildMenu()
    }
  }

  var disabled: Bool = false {
    didSet {
      popUp.isEnabled = !disabled
    }
  }

  var controlSize: ControlSize = .regular {
    didSet {
      guard controlSize != oldValue else { return }
      popUp.controlSize = DesktopControlHelpers.toNSControlSize(controlSize)
      popUp.font = DesktopControlHelpers.systemFont(for: controlSize)
      layoutNode.markDirty()
    }
  }

  var tintColor: Double? = nil {
    didSet {
      popUp.bezelColor = DesktopControlHelpers.nsColor(from: tintColor)
    }
  }

  var tooltip: String? = nil {
    didSet {
      popUp.toolTip = tooltip
    }
  }

  var accessibilityLabel: String? = nil {
    didSet {
      popUp.setAccessibilityLabel(accessibilityLabel)
    }
  }

  override init() throws {
    let control = NSPopUpButton(frame: .zero, pullsDown: false)
    control.autoenablesItems = false
    self.popUp = control
    self.view = DesktopControlHostView(control: control)
    self.layoutNode = DesktopControlHelpers.makeMeasuredLayoutNode {
      control.sizeToFit()
      let fit = control.fittingSize
      return CGSize(width: Swift.max(fit.width, 64), height: Swift.max(fit.height, 22))
    }
    try super.init()

    actionProxy.onAction = { [weak self] _ in
      self?.handleAction()
    }
    control.target = actionProxy
    control.action = #selector(ControlActionProxy.handleAction(_:))
  }

  deinit {
    dispose()
  }

  func setOnSelect(listener: (any Callback<(String, Double), Void>)?) throws {
    onSelectListener = listener
  }

  func dispose() {
    onSelectListener = nil
    DesktopControlHelpers.detachAction(of: popUp, proxy: actionProxy, host: view)
  }

  private func rebuildMenu() {
    popUp.removeAllItems()
    let menu = NSMenu()
    menu.autoenablesItems = false

    if pullsDown {
      let titleItem = NSMenuItem(title: placeholder ?? "Actions", action: nil, keyEquivalent: "")
      menu.addItem(titleItem)
    }

    for (idx, option) in options.enumerated() {
      if option.isSeparator == true {
        menu.addItem(.separator())
        continue
      }
      let item = NSMenuItem(title: option.label, action: nil, keyEquivalent: "")
      item.representedObject = option.id
      item.tag = idx
      item.isEnabled = !(option.disabled ?? false)
      if let img = DesktopControlHelpers.sfSymbol(option.symbolName, description: option.label) {
        item.image = img
      }
      menu.addItem(item)
    }

    popUp.menu = menu
    applySelection()
    layoutNode.markDirty()
  }

  private func applySelection() {
    DesktopControlHelpers.applyWithoutAnimation {
      if self.pullsDown {
        if let selectedId = self.selectedId {
          for item in self.popUp.itemArray {
            let itemId = item.representedObject as? String
            item.state = (itemId == selectedId) ? .on : .off
          }
        }
        return
      }
      if let selectedId = self.selectedId,
         let match = self.popUp.itemArray.first(where: { ($0.representedObject as? String) == selectedId }) {
        self.popUp.select(match)
      } else if self.popUp.numberOfItems > 0, self.selectedId == nil {
        self.popUp.select(nil)
      }
    }
  }

  private func handleAction() {
    guard !disabled else {
      applySelection()
      return
    }
    guard let chosen = popUp.selectedItem,
          let chosenId = chosen.representedObject as? String else {
      applySelection()
      return
    }
    let chosenIndex = chosen.tag
    let expectedGeneration = stateGeneration
    if let listener = onSelectListener {
      do {
        try listener.callSync(chosenId, Double(chosenIndex))
      } catch {
        DesktopErrorHandler.report(error)
      }
    }
    if stateGeneration == expectedGeneration {
      applySelection()
    }
  }
}

// MARK: - ComboBox (`NSComboBox`)

private final class ComboBoxDelegateProxy: NSObject, NSComboBoxDelegate {
  var onTextChange: (() -> Void)?
  var onSelectionChange: (() -> Void)?
  var onEndEditing: (() -> Void)?

  func controlTextDidChange(_ obj: Notification) {
    onTextChange?()
  }

  func comboBoxSelectionDidChange(_ notification: Notification) {
    onSelectionChange?()
  }

  func controlTextDidEndEditing(_ obj: Notification) {
    onEndEditing?()
  }
}

final class HybridDesktopComboBox: HybridNativeDesktopComboBoxSpec {
  typealias AllowedChildrenType = Never

  let view: DesktopControlHostView<NSComboBox>
  let layoutNode: LayoutNode
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private let comboBox: NSComboBox
  private let delegateProxy = ComboBoxDelegateProxy()
  private let actionProxy = ControlActionProxy()
  private var onValueChangeListener: (any Callback<String, Void>)?
  private var onSubmitListener: (any Callback<String, Void>)?
  private var stateGeneration: UInt64 = 0
  private var isApplyingProgrammatically = false
  private let textState = ControlledTextState()

  var items: [String] = [] {
    didSet {
      guard items != oldValue else { return }
      isApplyingProgrammatically = true
      comboBox.removeAllItems()
      comboBox.addItems(withObjectValues: items)
      isApplyingProgrammatically = false
      applyValue()
      layoutNode.markDirty()
    }
  }

  var value: String = "" {
    didSet {
      stateGeneration &+= 1
      applyValue()
    }
  }

  var placeholder: String? = nil {
    didSet {
      comboBox.placeholderString = placeholder
    }
  }

  var completes: Bool = true {
    didSet {
      comboBox.completes = completes
    }
  }

  var editable: Bool = true {
    didSet {
      comboBox.isEditable = editable
    }
  }

  var disabled: Bool = false {
    didSet {
      comboBox.isEnabled = !disabled
    }
  }

  var controlSize: ControlSize = .regular {
    didSet {
      guard controlSize != oldValue else { return }
      comboBox.controlSize = DesktopControlHelpers.toNSControlSize(controlSize)
      comboBox.font = DesktopControlHelpers.systemFont(for: controlSize)
      layoutNode.markDirty()
    }
  }

  var tooltip: String? = nil {
    didSet {
      comboBox.toolTip = tooltip
    }
  }

  var accessibilityLabel: String? = nil {
    didSet {
      comboBox.setAccessibilityLabel(accessibilityLabel)
    }
  }

  override init() throws {
    let control = NSComboBox()
    control.usesDataSource = false
    control.completes = true
    control.isEditable = true
    self.comboBox = control
    self.view = DesktopControlHostView(control: control)
    self.layoutNode = DesktopControlHelpers.makeMeasuredLayoutNode {
      let fit = control.fittingSize
      return CGSize(width: Swift.max(fit.width, 160), height: Swift.max(fit.height, 24))
    }
    try super.init()

    delegateProxy.onTextChange = { [weak self] in
      self?.handleProposedValue(self?.comboBox.stringValue ?? "")
    }
    delegateProxy.onSelectionChange = { [weak self] in
      guard let self else { return }
      let idx = self.comboBox.indexOfSelectedItem
      if idx >= 0, idx < self.items.count {
        self.handleProposedValue(self.items[idx])
      }
    }
    delegateProxy.onEndEditing = { [weak self] in
      guard let self else { return }
      self.handleSubmit()
      self.textState.reset()
      self.applyValue()
    }
    actionProxy.onAction = { [weak self] _ in
      self?.handleSubmit()
    }
    control.delegate = delegateProxy
    control.target = actionProxy
    control.action = #selector(ControlActionProxy.handleAction(_:))
  }

  deinit {
    dispose()
  }

  func setOnValueChange(listener: (any Callback<String, Void>)?) throws {
    onValueChangeListener = listener
  }

  func setOnSubmit(listener: (any Callback<String, Void>)?) throws {
    onSubmitListener = listener
  }

  func dispose() {
    onValueChangeListener = nil
    onSubmitListener = nil
    delegateProxy.onTextChange = nil
    delegateProxy.onSelectionChange = nil
    delegateProxy.onEndEditing = nil
    DesktopControlHelpers.onMainThread { [comboBox] in
      comboBox.delegate = nil
    }
    DesktopControlHelpers.detachAction(of: comboBox, proxy: actionProxy, host: view)
  }

  private func applyValue() {
    guard textState.shouldApply(value, current: comboBox.stringValue) else { return }
    isApplyingProgrammatically = true
    defer { isApplyingProgrammatically = false }
    DesktopControlHelpers.applyWithoutAnimation {
      self.comboBox.stringValue = self.value
      if let idx = self.items.firstIndex(of: self.value), self.comboBox.indexOfSelectedItem != idx {
        self.comboBox.selectItem(at: idx)
      }
    }
  }

  private func handleProposedValue(_ proposed: String) {
    guard !isApplyingProgrammatically, !disabled else { return }
    guard proposed != value || textState.isAwaitingValue else { return }
    // While the user types, keep their text and wait for JS to answer (see `ControlledTextState`).
    let isEditing = comboBox.currentEditor() != nil
    if isEditing {
      textState.propose(proposed)
    }
    let expectedGeneration = stateGeneration
    if let listener = onValueChangeListener {
      do {
        try listener.callSync(proposed)
      } catch {
        DesktopErrorHandler.report(error)
      }
    }
    if !isEditing && stateGeneration == expectedGeneration {
      applyValue()
    }
  }

  private func handleSubmit() {
    guard !isApplyingProgrammatically, !disabled else { return }
    let submitted = comboBox.stringValue
    if submitted != value && !textState.isAwaitingValue {
      handleProposedValue(submitted)
    }
    if let listener = onSubmitListener {
      do {
        try listener.callSync(submitted)
      } catch {
        DesktopErrorHandler.report(error)
      }
    }
  }
}

// MARK: - SearchField (`NSSearchField`)

private final class SearchFieldDelegateProxy: NSObject, NSSearchFieldDelegate {
  var onTextChange: (() -> Void)?
  var onEndEditing: (() -> Void)?
  var onSubmit: (() -> Void)?
  var onCancel: (() -> Void)?

  func controlTextDidChange(_ obj: Notification) {
    onTextChange?()
  }

  func controlTextDidEndEditing(_ obj: Notification) {
    onEndEditing?()
  }

  func control(_ control: NSControl, textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
    if commandSelector == #selector(NSResponder.insertNewline(_:)) {
      onSubmit?()
      return true
    }
    if commandSelector == #selector(NSResponder.cancelOperation(_:)) {
      onCancel?()
      return true
    }
    return false
  }
}

final class HybridDesktopSearchField: HybridNativeDesktopSearchFieldSpec {
  typealias AllowedChildrenType = Never

  let view: DesktopControlHostView<NSSearchField>
  let layoutNode: LayoutNode
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private let searchField: NSSearchField
  private let delegateProxy = SearchFieldDelegateProxy()
  private let actionProxy = ControlActionProxy()
  private var onValueChangeListener: (any Callback<String, Void>)?
  private var onSubmitListener: (any Callback<String, Void>)?
  private var onCancelListener: (any Callback<(), Void>)?
  private var stateGeneration: UInt64 = 0
  private var isApplyingProgrammatically = false
  private let textState = ControlledTextState()

  var value: String = "" {
    didSet {
      stateGeneration &+= 1
      applyValue()
    }
  }

  var placeholder: String? = nil {
    didSet {
      searchField.placeholderString = placeholder
    }
  }

  var sendsWholeSearchString: Bool = false {
    didSet {
      searchField.sendsWholeSearchString = sendsWholeSearchString
    }
  }

  var disabled: Bool = false {
    didSet {
      searchField.isEnabled = !disabled
    }
  }

  var controlSize: ControlSize = .regular {
    didSet {
      guard controlSize != oldValue else { return }
      searchField.controlSize = DesktopControlHelpers.toNSControlSize(controlSize)
      searchField.font = DesktopControlHelpers.systemFont(for: controlSize)
      layoutNode.markDirty()
    }
  }

  var tooltip: String? = nil {
    didSet {
      searchField.toolTip = tooltip
    }
  }

  var accessibilityLabel: String? = nil {
    didSet {
      searchField.setAccessibilityLabel(accessibilityLabel)
    }
  }

  override init() throws {
    let control = NSSearchField()
    control.sendsSearchStringImmediately = true
    control.sendsWholeSearchString = false
    self.searchField = control
    self.view = DesktopControlHostView(control: control)
    self.layoutNode = DesktopControlHelpers.makeMeasuredLayoutNode {
      let fit = control.fittingSize
      return CGSize(width: Swift.max(fit.width, 180), height: Swift.max(fit.height, 24))
    }
    try super.init()

    delegateProxy.onTextChange = { [weak self] in
      // With `sendsWholeSearchString`, the value is sent on Return or when the field is cleared.
      guard let self, !self.sendsWholeSearchString else { return }
      self.handleTextChange()
    }
    delegateProxy.onEndEditing = { [weak self] in
      guard let self else { return }
      self.textState.reset()
      self.applyValue()
    }
    delegateProxy.onSubmit = { [weak self] in
      self?.handleSubmit()
    }
    delegateProxy.onCancel = { [weak self] in
      self?.handleCancel()
    }
    actionProxy.onAction = { [weak self] _ in
      guard let self else { return }
      if self.searchField.stringValue.isEmpty && !self.value.isEmpty {
        self.handleTextChange()
        self.handleCancel()
      } else {
        self.handleTextChange()
      }
    }
    control.delegate = delegateProxy
    control.target = actionProxy
    control.action = #selector(ControlActionProxy.handleAction(_:))
  }

  deinit {
    dispose()
  }

  func setOnValueChange(listener: (any Callback<String, Void>)?) throws {
    onValueChangeListener = listener
  }

  func setOnSubmit(listener: (any Callback<String, Void>)?) throws {
    onSubmitListener = listener
  }

  func setOnCancel(listener: (any Callback<(), Void>)?) throws {
    onCancelListener = listener
  }

  func focus() throws -> Bool {
    guard let window = searchField.window else { return false }
    return window.makeFirstResponder(searchField)
  }

  func dispose() {
    onValueChangeListener = nil
    onSubmitListener = nil
    onCancelListener = nil
    delegateProxy.onTextChange = nil
    delegateProxy.onEndEditing = nil
    delegateProxy.onSubmit = nil
    delegateProxy.onCancel = nil
    DesktopControlHelpers.onMainThread { [searchField] in
      searchField.delegate = nil
    }
    DesktopControlHelpers.detachAction(of: searchField, proxy: actionProxy, host: view)
  }

  private func applyValue() {
    guard textState.shouldApply(value, current: searchField.stringValue) else { return }
    isApplyingProgrammatically = true
    defer { isApplyingProgrammatically = false }
    DesktopControlHelpers.applyWithoutAnimation {
      self.searchField.stringValue = self.value
    }
  }

  private func handleTextChange() {
    proposeValue(searchField.stringValue)
  }

  private func proposeValue(_ proposed: String) {
    guard !isApplyingProgrammatically, !disabled else { return }
    guard proposed != value || textState.isAwaitingValue else { return }
    // While the user types, keep their text and wait for JS to answer (see `ControlledTextState`).
    let isEditing = searchField.currentEditor() != nil
    if isEditing {
      textState.propose(proposed)
    }
    let expectedGeneration = stateGeneration
    if let listener = onValueChangeListener {
      do {
        try listener.callSync(proposed)
      } catch {
        DesktopErrorHandler.report(error)
      }
    }
    if !isEditing && stateGeneration == expectedGeneration {
      applyValue()
    }
  }

  private func handleSubmit() {
    guard !disabled else { return }
    if sendsWholeSearchString {
      handleTextChange()
    }
    if let listener = onSubmitListener {
      do {
        try listener.callSync(searchField.stringValue)
      } catch {
        DesktopErrorHandler.report(error)
      }
    }
  }

  private func handleCancel() {
    guard !disabled else { return }
    proposeValue("")
    if let listener = onCancelListener {
      do {
        try listener.callSync()
      } catch {
        DesktopErrorHandler.report(error)
      }
    }
  }
}

// MARK: - DatePicker (`NSDatePicker`)

final class HybridDesktopDatePicker: HybridNativeDesktopDatePickerSpec {
  typealias AllowedChildrenType = Never

  let view: DesktopControlHostView<NSDatePicker>
  let layoutNode: LayoutNode
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private let picker: NSDatePicker
  private let actionProxy = ControlActionProxy()
  private var onValueChangeListener: (any Callback<Double, Void>)?
  private var stateGeneration: UInt64 = 0

  var timestampMs: Double = 0 {
    didSet {
      stateGeneration &+= 1
      applyDate()
    }
  }

  var minTimestampMs: Double? = nil {
    didSet {
      picker.minDate = minTimestampMs.map { Date(timeIntervalSince1970: $0 / 1000.0) }
    }
  }

  var maxTimestampMs: Double? = nil {
    didSet {
      picker.maxDate = maxTimestampMs.map { Date(timeIntervalSince1970: $0 / 1000.0) }
    }
  }

  var mode: DatePickerMode = .date {
    didSet {
      guard mode != oldValue else { return }
      applyStyle()
    }
  }

  var pickerStyle: DatePickerStyle = .field {
    didSet {
      guard pickerStyle != oldValue else { return }
      applyStyle()
    }
  }

  var disabled: Bool = false {
    didSet {
      picker.isEnabled = !disabled
    }
  }

  var controlSize: ControlSize = .regular {
    didSet {
      guard controlSize != oldValue else { return }
      picker.controlSize = DesktopControlHelpers.toNSControlSize(controlSize)
      picker.font = DesktopControlHelpers.systemFont(for: controlSize)
      layoutNode.markDirty()
    }
  }

  var tintColor: Double? = nil {
    didSet {
      if let color = DesktopControlHelpers.nsColor(from: tintColor) {
        picker.textColor = color
      } else {
        picker.textColor = .controlTextColor
      }
    }
  }

  var tooltip: String? = nil {
    didSet {
      picker.toolTip = tooltip
    }
  }

  var accessibilityLabel: String? = nil {
    didSet {
      picker.setAccessibilityLabel(accessibilityLabel)
    }
  }

  override init() throws {
    let control = NSDatePicker()
    control.datePickerMode = .single
    control.datePickerStyle = .textFieldAndStepper
    control.datePickerElements = [.yearMonthDay]
    self.picker = control
    self.view = DesktopControlHostView(control: control)
    self.layoutNode = DesktopControlHelpers.makeMeasuredLayoutNode {
      control.sizeToFit()
      return control.fittingSize
    }
    try super.init()

    actionProxy.onAction = { [weak self] _ in
      self?.handleAction()
    }
    control.target = actionProxy
    control.action = #selector(ControlActionProxy.handleAction(_:))
  }

  deinit {
    dispose()
  }

  func setOnValueChange(listener: (any Callback<Double, Void>)?) throws {
    onValueChangeListener = listener
  }

  func dispose() {
    onValueChangeListener = nil
    DesktopControlHelpers.detachAction(of: picker, proxy: actionProxy, host: view)
  }

  private func applyStyle() {
    switch pickerStyle {
    case .field:
      picker.datePickerStyle = .textFieldAndStepper
    case .graphical:
      picker.datePickerStyle = .clockAndCalendar
    }
    switch mode {
    case .date:
      picker.datePickerElements = [.yearMonthDay]
    case .time:
      picker.datePickerElements = [.hourMinute]
    case .dateandtime:
      picker.datePickerElements = [.yearMonthDay, .hourMinute]
    }
    layoutNode.markDirty()
  }

  private func applyDate() {
    let date = Date(timeIntervalSince1970: timestampMs / 1000.0)
    DesktopControlHelpers.applyWithoutAnimation {
      self.picker.dateValue = date
    }
  }

  private func handleAction() {
    guard !disabled else {
      applyDate()
      return
    }
    let proposedMs = (picker.dateValue.timeIntervalSince1970 * 1000.0).rounded()
    let expectedGeneration = stateGeneration
    if let listener = onValueChangeListener {
      do {
        try listener.callSync(proposedMs)
      } catch {
        DesktopErrorHandler.report(error)
      }
    }
    if stateGeneration == expectedGeneration {
      applyDate()
    }
  }
}

// MARK: - ColorWell (`NSColorWell`)

final class HybridDesktopColorWell: HybridNativeDesktopColorWellSpec {
  typealias AllowedChildrenType = Never

  let view: DesktopControlHostView<NSColorWell>
  let layoutNode: LayoutNode
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private let colorWell: NSColorWell
  private let actionProxy = ControlActionProxy()
  private var onColorChangeListener: (any Callback<Double, Void>)?
  private var stateGeneration: UInt64 = 0

  var color: Double = 0x007affff {
    didSet {
      stateGeneration &+= 1
      applyColor()
    }
  }

  var supportsAlpha: Bool = true {
    didSet {
      if #available(macOS 14.0, *) {
        colorWell.supportsAlpha = supportsAlpha
      }
    }
  }

  var wellStyle: ColorWellStyle = .minimal {
    didSet {
      guard wellStyle != oldValue else { return }
      applyStyle()
    }
  }

  var disabled: Bool = false {
    didSet {
      colorWell.isEnabled = !disabled
    }
  }

  var controlSize: ControlSize = .regular {
    didSet {
      guard controlSize != oldValue else { return }
      colorWell.controlSize = DesktopControlHelpers.toNSControlSize(controlSize)
      layoutNode.markDirty()
    }
  }

  var tooltip: String? = nil {
    didSet {
      colorWell.toolTip = tooltip
    }
  }

  var accessibilityLabel: String? = nil {
    didSet {
      colorWell.setAccessibilityLabel(accessibilityLabel)
    }
  }

  override init() throws {
    let control = NSColorWell(style: .minimal)
    if #available(macOS 14.0, *) {
      control.supportsAlpha = true
    }
    control.color = NSColor(rgba: 0x007affff)
    self.colorWell = control
    self.view = DesktopControlHostView(control: control)
    self.layoutNode = DesktopControlHelpers.makeMeasuredLayoutNode {
      let fit = control.fittingSize
      return CGSize(width: Swift.max(fit.width, 44), height: Swift.max(fit.height, 24))
    }
    try super.init()

    actionProxy.onAction = { [weak self] _ in
      self?.handleAction()
    }
    control.target = actionProxy
    control.action = #selector(ControlActionProxy.handleAction(_:))
  }

  deinit {
    dispose()
  }

  func setOnColorChange(listener: (any Callback<Double, Void>)?) throws {
    onColorChangeListener = listener
  }

  func dispose() {
    onColorChangeListener = nil
    DesktopControlHelpers.onMainThread { [colorWell] in
      if colorWell.isActive {
        colorWell.deactivate()
      }
    }
    DesktopControlHelpers.detachAction(of: colorWell, proxy: actionProxy, host: view)
  }

  private func applyStyle() {
    switch wellStyle {
    case .default:
      colorWell.colorWellStyle = .default
    case .minimal:
      colorWell.colorWellStyle = .minimal
    case .expanded:
      colorWell.colorWellStyle = .expanded
    }
    layoutNode.markDirty()
  }

  private func applyColor() {
    guard let nsColor = DesktopControlHelpers.nsColor(from: color) else { return }
    DesktopControlHelpers.applyWithoutAnimation {
      self.colorWell.color = nsColor
    }
  }

  private func handleAction() {
    guard !disabled else {
      applyColor()
      return
    }
    let packed = colorWell.color.rgba ?? 0x000000ff
    let expectedGeneration = stateGeneration
    if let listener = onColorChangeListener {
      do {
        try listener.callSync(Double(packed))
      } catch {
        DesktopErrorHandler.report(error)
      }
    }
    if stateGeneration == expectedGeneration {
      applyColor()
    }
  }
}
