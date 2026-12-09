internal import AppKit
internal import NitroModules

final class HybridContainerView: HybridContainerViewSpec {
  typealias AllowedChildrenType = any View

  let view = NativeContainerView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var cornerRadius: Double {
    get { Double(view.requestedCornerRadius) }
    set { view.setRequestedCornerRadius(CGFloat(newValue)) }
  }

  override init() throws {
    try super.init()
  }

  func setBackgroundGradient(gradient: LinearGradientOptions) throws {
    try view.setBackgroundGradient(gradient)
  }

  func setBoxShadows(shadows: [BoxShadowOptions], renderEffectOnAndroid _: Bool?) throws {
    try view.setBoxShadows(shadows)
  }
}
