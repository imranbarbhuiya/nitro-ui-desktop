internal import AppKit
internal import NitroModules
internal import NitroUIRenderer

final class HybridNativeLiquidGlassView: HybridNativeLiquidGlassViewSpec {
  typealias AllowedChildrenType = any View

  let view = LiquidGlassHostView(frame: .zero)
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  override init() throws {
    try super.init()
    view.updateEffect()
  }

  var effect: LiquidGlassEffect = .regular {
    didSet {
      view.glassEffect = effect
      view.updateEffect()
    }
  }

  var interactive = false {
    didSet {
      view.isInteractive = interactive
      view.updateEffect()
    }
  }

  var tintColor: Double? {
    didSet {
      view.glassTintColor = tintColor.map { NSColor(rgba: UInt32($0)) }
      view.updateEffect()
    }
  }

  var colorScheme: LiquidGlassColorScheme = .system {
    didSet {
      view.applyColorScheme(colorScheme)
    }
  }

  var animated = true {
    didSet { view.animatesChanges = animated }
  }

  var animationDuration: Double? {
    didSet { view.animationDuration = animationDuration }
  }

  var cornerRadius: Double {
    get { Double(view.glassCornerRadius) }
    set {
      view.glassCornerRadius = CGFloat(newValue)
      view.layer?.cornerRadius = CGFloat(newValue)
      view.updateEffect()
    }
  }

  // Embed children inside the flipped contentHost managed by NSGlassEffectView.contentView.
  func appendChild(child: any HybridViewSpec) throws {
    view.contentHost.addSubview(child.view)
    child.parentReference = self
  }

  func insertBefore(child: any HybridViewSpec, beforeChild: any HybridViewSpec) throws {
    if child === beforeChild {
      return
    }
    view.contentHost.addSubview(child.view, positioned: .below, relativeTo: beforeChild.view)
    child.parentReference = self
  }

  func removeChild(child: any HybridViewSpec) throws {
    child.view.removeFromSuperview()
    child.parentReference = nil
  }
}
