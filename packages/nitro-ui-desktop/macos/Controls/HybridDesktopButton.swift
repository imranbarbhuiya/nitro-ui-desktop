internal import AppKit
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer

final class HybridDesktopButton: HybridNativeDesktopButtonSpec {
  typealias AllowedChildrenType = Never

  let view: DesktopControlHostView<NSButton>
  let layoutNode: LayoutNode
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private let button: NSButton
  private let actionProxy = ControlActionProxy()
  private var onPressListener: (any Callback<(), Void>)?
  private var onPressedChangeListener: (any Callback<Bool, Void>)?
  private var stateGeneration: UInt64 = 0

  var title: String = "" {
    didSet {
      guard title != oldValue else { return }
      applyButtonStyle()
    }
  }

  var symbolName: String? = nil {
    didSet {
      guard symbolName != oldValue else { return }
      applyButtonStyle()
    }
  }

  var variant: DesktopButtonVariant = .push {
    didSet {
      guard variant != oldValue else { return }
      applyButtonStyle()
    }
  }

  var role: DesktopButtonRole = .normal {
    didSet {
      guard role != oldValue else { return }
      applyButtonStyle()
    }
  }

  var pressed: Bool = false {
    didSet {
      stateGeneration &+= 1
      applyPressedState()
    }
  }

  var disabled: Bool = false {
    didSet {
      button.isEnabled = !disabled
    }
  }

  var controlSize: ControlSize = .regular {
    didSet {
      guard controlSize != oldValue else { return }
      applyButtonStyle()
    }
  }

  var tintColor: Double? = nil {
    didSet {
      guard tintColor != oldValue else { return }
      applyButtonStyle()
    }
  }

  var tooltip: String? = nil {
    didSet {
      button.toolTip = tooltip
    }
  }

  var accessibilityLabel: String? = nil {
    didSet {
      button.setAccessibilityLabel(accessibilityLabel)
    }
  }

  override init() throws {
    let nativeButton = NSButton(title: "", target: nil, action: nil)
    self.button = nativeButton
    self.view = DesktopControlHostView(control: nativeButton)
    self.layoutNode = DesktopControlHelpers.makeMeasuredLayoutNode {
      nativeButton.sizeToFit()
      let fit = nativeButton.fittingSize
      return CGSize(width: max(fit.width, 24), height: max(fit.height, 20))
    }
    try super.init()

    actionProxy.onAction = { [weak self] _ in
      self?.handleAction()
    }
    nativeButton.target = actionProxy
    nativeButton.action = #selector(ControlActionProxy.handleAction(_:))
    applyButtonStyle()
  }

  deinit {
    dispose()
  }

  func setOnPress(listener: (any Callback<(), Void>)?) throws {
    onPressListener = listener
  }

  func setOnPressedChange(listener: (any Callback<Bool, Void>)?) throws {
    onPressedChangeListener = listener
  }

  func dispose() {
    onPressListener = nil
    onPressedChangeListener = nil
    DesktopControlHelpers.detachAction(of: button, proxy: actionProxy, host: view)
  }

  private func applyButtonStyle() {
    let nsSize = DesktopControlHelpers.toNSControlSize(controlSize)
    button.controlSize = nsSize
    button.font = DesktopControlHelpers.systemFont(for: controlSize)
    button.title = title

    let image = DesktopControlHelpers.sfSymbol(symbolName, description: accessibilityLabel ?? title)
    button.image = image
    if image != nil && title.isEmpty {
      button.imagePosition = .imageOnly
    } else if image != nil {
      button.imagePosition = .imageLeading
    } else {
      button.imagePosition = .noImage
    }

    switch role {
    case .normal:
      button.setButtonType(.momentaryPushIn)
    case .toggle:
      button.setButtonType(.pushOnPushOff)
    }

    button.hasDestructiveAction = false
    button.keyEquivalent = ""
    button.isBordered = true
    button.bezelColor = nil
    button.contentTintColor = nil

    switch variant {
    case .push:
      button.bezelStyle = .push
    case .default:
      button.bezelStyle = .push
      button.keyEquivalent = "\r"
    case .destructive:
      button.bezelStyle = .push
      button.hasDestructiveAction = true
      button.bezelColor = .systemRed
    case .borderless:
      button.isBordered = false
      button.bezelStyle = .inline
    case .inline:
      button.bezelStyle = .inline
    case .glass:
      if #available(macOS 26.0, *) {
        button.bezelStyle = .glass
      } else {
        button.bezelStyle = .push
      }
    }

    if let customTint = DesktopControlHelpers.nsColor(from: tintColor) {
      if variant == .borderless {
        button.contentTintColor = customTint
      } else {
        button.bezelColor = customTint
      }
    }

    applyPressedState()
    layoutNode.markDirty()
  }

  private func applyPressedState() {
    DesktopControlHelpers.applyWithoutAnimation {
      if self.role == .toggle {
        self.button.state = self.pressed ? .on : .off
      } else {
        self.button.state = .off
      }
    }
  }

  private func handleAction() {
    guard !disabled else {
      applyPressedState()
      return
    }

    if role == .toggle {
      let proposed = button.state == .on
      let expectedGeneration = stateGeneration
      if let listener = onPressedChangeListener {
        do {
          try listener.callSync(proposed)
        } catch {
          DesktopErrorHandler.report(error)
        }
      }
      if stateGeneration == expectedGeneration {
        // React did not synchronously accept the new state; snap back without flicker.
        // If React accepts asynchronously in the microtask, its setter will update `pressed`.
        applyPressedState()
      }
    }

    if let onPressListener {
      do {
        try onPressListener.callSync()
      } catch {
        DesktopErrorHandler.report(error)
      }
    }
  }
}
