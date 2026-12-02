internal import AppKit
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer

// MARK: - Switch (`NSSwitch`)

final class HybridDesktopSwitch: HybridNativeDesktopSwitchSpec {
  typealias AllowedChildrenType = Never

  let view: DesktopControlHostView<NSSwitch>
  let layoutNode: LayoutNode
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private let switchControl: NSSwitch
  private let actionProxy = ControlActionProxy()
  private var onValueChangeListener: (any Callback<Bool, Void>)?
  private var stateGeneration: UInt64 = 0

  var value: Bool = false {
    didSet {
      stateGeneration &+= 1
      applyValue()
    }
  }

  var disabled: Bool = false {
    didSet {
      switchControl.isEnabled = !disabled
    }
  }

  var controlSize: ControlSize = .regular {
    didSet {
      guard controlSize != oldValue else { return }
      switchControl.controlSize = DesktopControlHelpers.toNSControlSize(controlSize)
      layoutNode.markDirty()
    }
  }

  var tintColor: Double? = nil {
    didSet {
      // NSSwitch uses the system accent color on macOS; apply subtle layer tint filter only if unset?
      // Keep native AppKit rendering authentic (no fake overlay).
      _ = tintColor
    }
  }

  var tooltip: String? = nil {
    didSet {
      switchControl.toolTip = tooltip
    }
  }

  var accessibilityLabel: String? = nil {
    didSet {
      switchControl.setAccessibilityLabel(accessibilityLabel)
    }
  }

  override init() throws {
    let control = NSSwitch()
    self.switchControl = control
    self.view = DesktopControlHostView(control: control)
    self.layoutNode = DesktopControlHelpers.makeMeasuredLayoutNode {
      control.fittingSize
    }
    try super.init()

    actionProxy.onAction = { [weak self] _ in
      self?.handleAction()
    }
    control.target = actionProxy
    control.action = #selector(ControlActionProxy.handleAction(_:))
    applyValue()
  }

  deinit {
    dispose()
  }

  func setOnValueChange(listener: (any Callback<Bool, Void>)?) throws {
    onValueChangeListener = listener
  }

  func dispose() {
    onValueChangeListener = nil
    actionProxy.onAction = nil
    switchControl.target = nil
    switchControl.action = nil
  }

  private func applyValue() {
    DesktopControlHelpers.applyWithoutAnimation {
      self.switchControl.state = self.value ? .on : .off
    }
  }

  private func handleAction() {
    guard !disabled else {
      applyValue()
      return
    }
    let proposed = switchControl.state == .on
    let expectedGeneration = stateGeneration
    if let listener = onValueChangeListener {
      do {
        try listener.callSync(proposed)
      } catch {
        DesktopErrorHandler.report(error)
      }
    }
    if stateGeneration == expectedGeneration {
      applyValue()
    }
  }
}

// MARK: - Checkbox (`NSButton(checkboxWithTitle:)`)

final class HybridDesktopCheckbox: HybridNativeDesktopCheckboxSpec {
  typealias AllowedChildrenType = Never

  let view: DesktopControlHostView<NSButton>
  let layoutNode: LayoutNode
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private let checkbox: NSButton
  private let actionProxy = ControlActionProxy()
  private var onChangeListener: (any Callback<Bool, Void>)?
  private var stateGeneration: UInt64 = 0

  var label: String = "" {
    didSet {
      guard label != oldValue else { return }
      checkbox.title = label
      layoutNode.markDirty()
    }
  }

  var checked: Bool = false {
    didSet {
      stateGeneration &+= 1
      applyState()
    }
  }

  var mixed: Bool = false {
    didSet {
      stateGeneration &+= 1
      checkbox.allowsMixedState = mixed
      applyState()
    }
  }

  var disabled: Bool = false {
    didSet {
      checkbox.isEnabled = !disabled
    }
  }

  var controlSize: ControlSize = .regular {
    didSet {
      guard controlSize != oldValue else { return }
      checkbox.controlSize = DesktopControlHelpers.toNSControlSize(controlSize)
      checkbox.font = DesktopControlHelpers.systemFont(for: controlSize)
      layoutNode.markDirty()
    }
  }

  var tintColor: Double? = nil {
    didSet {
      checkbox.contentTintColor = DesktopControlHelpers.nsColor(from: tintColor)
    }
  }

  var tooltip: String? = nil {
    didSet {
      checkbox.toolTip = tooltip
    }
  }

  var accessibilityLabel: String? = nil {
    didSet {
      checkbox.setAccessibilityLabel(accessibilityLabel)
    }
  }

  override init() throws {
    let control = NSButton(checkboxWithTitle: "", target: nil, action: nil)
    self.checkbox = control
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
    applyState()
  }

  deinit {
    dispose()
  }

  func setOnChange(listener: (any Callback<Bool, Void>)?) throws {
    onChangeListener = listener
  }

  func dispose() {
    onChangeListener = nil
    actionProxy.onAction = nil
    checkbox.target = nil
    checkbox.action = nil
  }

  private func applyState() {
    DesktopControlHelpers.applyWithoutAnimation {
      if self.mixed {
        self.checkbox.state = .mixed
      } else {
        self.checkbox.state = self.checked ? .on : .off
      }
    }
  }

  private func handleAction() {
    guard !disabled else {
      applyState()
      return
    }
    let proposed = checkbox.state == .on
    let expectedGeneration = stateGeneration
    if let listener = onChangeListener {
      do {
        try listener.callSync(proposed)
      } catch {
        DesktopErrorHandler.report(error)
      }
    }
    if stateGeneration == expectedGeneration {
      applyState()
    }
  }
}

// MARK: - RadioGroup (`NSButton(radioButtonWithTitle:)` in `NSStackView`)

final class HybridDesktopRadioGroup: HybridNativeDesktopRadioGroupSpec {
  typealias AllowedChildrenType = Never

  let view: DesktopControlHostView<NSStackView>
  let layoutNode: LayoutNode
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private let stackView: NSStackView
  private var buttons: [(id: String, button: NSButton)] = []
  private let actionProxy = ControlActionProxy()
  private var onSelectListener: (any Callback<String, Void>)?
  private var stateGeneration: UInt64 = 0

  var options: [RadioOption] = [] {
    didSet {
      rebuildButtons()
    }
  }

  var selectedId: String? = nil {
    didSet {
      stateGeneration &+= 1
      applySelection()
    }
  }

  var orientation: RadioOrientation = .vertical {
    didSet {
      guard orientation != oldValue else { return }
      stackView.orientation = orientation == .horizontal ? .horizontal : .vertical
      stackView.alignment = orientation == .horizontal ? .centerY : .leading
      layoutNode.markDirty()
    }
  }

  var spacing: Double = 6 {
    didSet {
      stackView.spacing = CGFloat(max(0, spacing))
      layoutNode.markDirty()
    }
  }

  var disabled: Bool = false {
    didSet {
      applyEnabledState()
    }
  }

  var controlSize: ControlSize = .regular {
    didSet {
      guard controlSize != oldValue else { return }
      applyControlSize()
      layoutNode.markDirty()
    }
  }

  var tintColor: Double? = nil {
    didSet {
      let color = DesktopControlHelpers.nsColor(from: tintColor)
      for entry in buttons {
        entry.button.contentTintColor = color
      }
    }
  }

  var tooltip: String? = nil {
    didSet {
      stackView.toolTip = tooltip
    }
  }

  var accessibilityLabel: String? = nil {
    didSet {
      stackView.setAccessibilityLabel(accessibilityLabel)
      stackView.setAccessibilityRole(.radioGroup)
    }
  }

  override init() throws {
    let stack = NSStackView()
    stack.orientation = .vertical
    stack.alignment = .leading
    stack.spacing = 6
    stack.setAccessibilityRole(.radioGroup)
    self.stackView = stack
    self.view = DesktopControlHostView(control: stack)
    self.layoutNode = DesktopControlHelpers.makeMeasuredLayoutNode {
      stack.layoutSubtreeIfNeeded()
      let fit = stack.fittingSize
      return CGSize(width: max(fit.width, 20), height: max(fit.height, 20))
    }
    try super.init()

    actionProxy.onAction = { [weak self] sender in
      self?.handleAction(sender)
    }
  }

  deinit {
    dispose()
  }

  func setOnSelect(listener: (any Callback<String, Void>)?) throws {
    onSelectListener = listener
  }

  func dispose() {
    onSelectListener = nil
    actionProxy.onAction = nil
    for entry in buttons {
      entry.button.target = nil
      entry.button.action = nil
    }
  }

  private func rebuildButtons() {
    for entry in buttons {
      entry.button.target = nil
      entry.button.action = nil
      stackView.removeArrangedSubview(entry.button)
      entry.button.removeFromSuperview()
    }
    buttons.removeAll()

    let nsSize = DesktopControlHelpers.toNSControlSize(controlSize)
    let font = DesktopControlHelpers.systemFont(for: controlSize)
    let color = DesktopControlHelpers.nsColor(from: tintColor)

    for (index, option) in options.enumerated() {
      let btn = NSButton(
        radioButtonWithTitle: option.label,
        target: actionProxy,
        action: #selector(ControlActionProxy.handleAction(_:))
      )
      btn.tag = index
      btn.controlSize = nsSize
      btn.font = font
      btn.contentTintColor = color
      btn.isEnabled = !disabled && !(option.disabled ?? false)
      btn.state = (option.id == selectedId) ? .on : .off
      stackView.addArrangedSubview(btn)
      buttons.append((option.id, btn))
    }
    layoutNode.markDirty()
  }

  private func applyControlSize() {
    let nsSize = DesktopControlHelpers.toNSControlSize(controlSize)
    let font = DesktopControlHelpers.systemFont(for: controlSize)
    for entry in buttons {
      entry.button.controlSize = nsSize
      entry.button.font = font
    }
  }

  private func applyEnabledState() {
    for (index, entry) in buttons.enumerated() {
      let itemDisabled = index < options.count ? (options[index].disabled ?? false) : false
      entry.button.isEnabled = !disabled && !itemDisabled
    }
  }

  private func applySelection() {
    DesktopControlHelpers.applyWithoutAnimation {
      for entry in self.buttons {
        entry.button.state = (entry.id == self.selectedId) ? .on : .off
      }
    }
  }

  private func handleAction(_ sender: Any?) {
    guard !disabled, let clicked = sender as? NSButton else {
      applySelection()
      return
    }
    let idx = clicked.tag
    guard idx >= 0, idx < buttons.count else {
      applySelection()
      return
    }
    let chosenId = buttons[idx].id
    let expectedGeneration = stateGeneration
    if let listener = onSelectListener {
      do {
        try listener.callSync(chosenId)
      } catch {
        DesktopErrorHandler.report(error)
      }
    }
    if stateGeneration == expectedGeneration {
      applySelection()
    }
  }
}
