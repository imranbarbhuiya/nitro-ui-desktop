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

  // Setters only record changes. afterUpdate applies them once all props of an update are set,
  // so animated and animationDuration apply no matter which order the props come in.
  private var needsEffectUpdate = false
  private var needsTintUpdate = false

  var effect: LiquidGlassEffect = .regular {
    didSet {
      view.glassEffect = effect
      needsEffectUpdate = true
    }
  }

  var interactive = false {
    didSet {
      view.isInteractive = interactive
      needsEffectUpdate = true
    }
  }

  var tintColor: Double? {
    didSet { needsTintUpdate = true }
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
      needsEffectUpdate = true
    }
  }

  func afterUpdate() throws {
    if needsTintUpdate {
      view.glassTintColor = try tintColor.map(NSColor.init(rgba:))
      needsTintUpdate = false
      needsEffectUpdate = true
    }
    guard needsEffectUpdate else { return }
    needsEffectUpdate = false
    view.updateEffect()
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
