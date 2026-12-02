internal import AppKit
internal import NitroModules
internal import NitroUIRenderer

final class HybridNavigationSharedElement: HybridNavigationSharedElementSpec {
  typealias AllowedChildrenType = any View

  let view = FlippedView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var sharedElementId: String? {
    get { fatalError("NavigationSharedElement is not implemented on macOS yet.") }
    set { fatalError("NavigationSharedElement is not implemented on macOS yet.") }
  }

  override init() throws {
    throw RuntimeError("NavigationSharedElement is not implemented on macOS yet.")
  }
}
