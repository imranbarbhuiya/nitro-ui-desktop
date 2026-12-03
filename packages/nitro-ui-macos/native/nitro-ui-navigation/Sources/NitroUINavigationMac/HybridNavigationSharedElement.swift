internal import AppKit
internal import NitroModules
internal import NitroUIRenderer

final class HybridNavigationSharedElement: HybridNavigationSharedElementSpec {
  typealias AllowedChildrenType = any View

  let view = NavigationSharedElementView(frame: .zero)
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var sharedElementId: String? {
    get { return view.sharedElementId }
    set { view.sharedElementId = newValue }
  }
}
