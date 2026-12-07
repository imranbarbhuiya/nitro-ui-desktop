internal import AppKit
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer

// MARK: - Slider (`NSSlider`)

final class HybridDesktopSlider: HybridNativeDesktopSliderSpec {
  typealias AllowedChildrenType = Never

  let view: DesktopControlHostView<NSSlider>
  let layoutNode: LayoutNode
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private let slider: NSSlider
  private let actionProxy = ControlActionProxy()
  private var onValueChangeListener: (any Callback<Double, Void>)?
  private var stateGeneration: UInt64 = 0

  var value: Double = 0 {
    didSet {
      stateGeneration &+= 1
      applyValue()
    }
  }

  var min: Double = 0 {
    didSet {
      slider.minValue = min
      applyValue()
    }
  }

  var max: Double = 100 {
    didSet {
      slider.maxValue = max
      applyValue()
    }
  }

  var tickMarks: Double = 0 {
    didSet {
      slider.numberOfTickMarks = Swift.max(0, DesktopControlHelpers.integer(from: tickMarks) ?? 0)
      layoutNode.markDirty()
    }
  }

  var allowsTickMarkValuesOnly: Bool = false {
    didSet {
      slider.allowsTickMarkValuesOnly = allowsTickMarkValuesOnly
    }
  }

  var continuous: Bool = true {
    didSet {
      slider.isContinuous = continuous
    }
  }

  var disabled: Bool = false {
    didSet {
      slider.isEnabled = !disabled
    }
  }

  var controlSize: ControlSize = .regular {
    didSet {
      guard controlSize != oldValue else { return }
      slider.controlSize = DesktopControlHelpers.toNSControlSize(controlSize)
      layoutNode.markDirty()
    }
  }

  var tintColor: Double? = nil {
    didSet {
      slider.trackFillColor = DesktopControlHelpers.nsColor(from: tintColor)
    }
  }

  var tooltip: String? = nil {
    didSet {
      slider.toolTip = tooltip
    }
  }

  var accessibilityLabel: String? = nil {
    didSet {
      slider.setAccessibilityLabel(accessibilityLabel)
    }
  }

  override init() throws {
    let control = NSSlider(value: 0, minValue: 0, maxValue: 100, target: nil, action: nil)
    control.isContinuous = true
    self.slider = control
    self.view = DesktopControlHostView(control: control)
    self.layoutNode = DesktopControlHelpers.makeMeasuredLayoutNode {
      let fit = control.fittingSize
      return CGSize(width: Swift.max(fit.width, 140), height: Swift.max(fit.height, 20))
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
    DesktopControlHelpers.detachAction(of: slider, proxy: actionProxy, host: view)
  }

  private func applyValue() {
    let clamped = Swift.min(Swift.max(value, min), max)
    DesktopControlHelpers.applyWithoutAnimation {
      self.slider.doubleValue = clamped
    }
  }

  private func handleAction() {
    guard !disabled else {
      applyValue()
      return
    }
    let proposed = slider.doubleValue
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

// MARK: - Stepper (`NSStepper`)

final class HybridDesktopStepper: HybridNativeDesktopStepperSpec {
  typealias AllowedChildrenType = Never

  let view: DesktopControlHostView<NSStepper>
  let layoutNode: LayoutNode
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private let stepper: NSStepper
  private let actionProxy = ControlActionProxy()
  private var onValueChangeListener: (any Callback<Double, Void>)?
  private var stateGeneration: UInt64 = 0

  var value: Double = 0 {
    didSet {
      stateGeneration &+= 1
      applyValue()
    }
  }

  var min: Double = 0 {
    didSet {
      stepper.minValue = min
      applyValue()
    }
  }

  var max: Double = 100 {
    didSet {
      stepper.maxValue = max
      applyValue()
    }
  }

  var step: Double = 1 {
    didSet {
      stepper.increment = step
    }
  }

  var wraps: Bool = false {
    didSet {
      stepper.valueWraps = wraps
    }
  }

  var autorepeat: Bool = true {
    didSet {
      stepper.autorepeat = autorepeat
    }
  }

  var disabled: Bool = false {
    didSet {
      stepper.isEnabled = !disabled
    }
  }

  var controlSize: ControlSize = .regular {
    didSet {
      guard controlSize != oldValue else { return }
      stepper.controlSize = DesktopControlHelpers.toNSControlSize(controlSize)
      layoutNode.markDirty()
    }
  }

  var tooltip: String? = nil {
    didSet {
      stepper.toolTip = tooltip
    }
  }

  var accessibilityLabel: String? = nil {
    didSet {
      stepper.setAccessibilityLabel(accessibilityLabel)
    }
  }

  override init() throws {
    let control = NSStepper()
    control.minValue = 0
    control.maxValue = 100
    control.increment = 1
    control.valueWraps = false
    control.autorepeat = true
    self.stepper = control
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
  }

  deinit {
    dispose()
  }

  func setOnValueChange(listener: (any Callback<Double, Void>)?) throws {
    onValueChangeListener = listener
  }

  func dispose() {
    onValueChangeListener = nil
    DesktopControlHelpers.detachAction(of: stepper, proxy: actionProxy, host: view)
  }

  private func applyValue() {
    let clamped = Swift.min(Swift.max(value, min), max)
    DesktopControlHelpers.applyWithoutAnimation {
      self.stepper.doubleValue = clamped
    }
  }

  private func handleAction() {
    guard !disabled else {
      applyValue()
      return
    }
    let proposed = stepper.doubleValue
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

// MARK: - ProgressIndicator (`NSProgressIndicator`)

final class HybridDesktopProgressIndicator: HybridNativeDesktopProgressIndicatorSpec {
  typealias AllowedChildrenType = Never

  let view: DesktopControlHostView<NSProgressIndicator>
  let layoutNode: LayoutNode
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private let indicator: NSProgressIndicator
  private var isAnimating = false

  var variant: ProgressVariant = .bar {
    didSet {
      guard variant != oldValue else { return }
      applyConfig()
    }
  }

  var indeterminate: Bool = false {
    didSet {
      guard indeterminate != oldValue else { return }
      applyConfig()
    }
  }

  var value: Double = 0 {
    didSet {
      indicator.doubleValue = Swift.min(Swift.max(value, min), max)
    }
  }

  var min: Double = 0 {
    didSet {
      indicator.minValue = min
      indicator.doubleValue = Swift.min(Swift.max(value, min), max)
    }
  }

  var max: Double = 100 {
    didSet {
      indicator.maxValue = max
      indicator.doubleValue = Swift.min(Swift.max(value, min), max)
    }
  }

  var controlSize: ControlSize = .regular {
    didSet {
      guard controlSize != oldValue else { return }
      applyConfig()
    }
  }

  var tintColor: Double? = nil {
    didSet {
      // NSProgressIndicator uses system accent; avoid fake wrappers.
      _ = tintColor
    }
  }

  var tooltip: String? = nil {
    didSet {
      indicator.toolTip = tooltip
    }
  }

  var accessibilityLabel: String? = nil {
    didSet {
      indicator.setAccessibilityLabel(accessibilityLabel)
    }
  }

  override init() throws {
    let control = NSProgressIndicator()
    control.style = .bar
    control.isIndeterminate = false
    control.minValue = 0
    control.maxValue = 100
    control.doubleValue = 0
    control.isDisplayedWhenStopped = true
    self.indicator = control
    self.view = DesktopControlHostView(control: control)
    self.layoutNode = DesktopControlHelpers.makeMeasuredLayoutNode {
      control.sizeToFit()
      let fit = control.fittingSize
      if control.style == .bar {
        return CGSize(width: Swift.max(fit.width, 160), height: Swift.max(fit.height, 6))
      }
      return CGSize(width: Swift.max(fit.width, 16), height: Swift.max(fit.height, 16))
    }
    try super.init()

    view.onMovedToWindow = { [weak self] window in
      self?.syncAnimation(inWindow: window != nil)
    }
    applyConfig()
  }

  deinit {
    dispose()
  }

  func dispose() {
    let wasAnimating = isAnimating
    isAnimating = false
    DesktopControlHelpers.onMainThread { [view, indicator] in
      view.onMovedToWindow = nil
      if wasAnimating {
        indicator.stopAnimation(nil)
      }
    }
  }

  private func applyConfig() {
    indicator.style = variant == .spinner ? .spinning : .bar
    indicator.isIndeterminate = indeterminate
    indicator.controlSize = DesktopControlHelpers.toNSControlSize(controlSize)
    indicator.minValue = min
    indicator.maxValue = max
    indicator.doubleValue = Swift.min(Swift.max(value, min), max)
    syncAnimation(inWindow: view.window != nil)
    layoutNode.markDirty()
  }

  private func syncAnimation(inWindow: Bool) {
    let shouldAnimate = inWindow && indeterminate
    if shouldAnimate && !isAnimating {
      indicator.startAnimation(nil)
      isAnimating = true
    } else if !shouldAnimate && isAnimating {
      indicator.stopAnimation(nil)
      isAnimating = false
    }
  }
}
