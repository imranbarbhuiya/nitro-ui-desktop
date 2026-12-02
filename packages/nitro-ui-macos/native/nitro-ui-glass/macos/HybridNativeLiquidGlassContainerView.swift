internal import AppKit
internal import NitroModules
internal import NitroUIRenderer

final class HybridNativeLiquidGlassContainerView: HybridNativeLiquidGlassContainerViewSpec {
  typealias AllowedChildrenType = any View

  let view = LiquidGlassContainerHostView(frame: .zero)
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var spacing: Double = 0 {
    didSet { view.spacing = CGFloat(spacing) }
  }

  override init() throws {
    try super.init()
    view.updateEffect()
  }

  // Descendant NSGlassEffectViews merge when placed inside NSGlassEffectContainerView.contentView.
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
