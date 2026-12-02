internal import AppKit
internal import NitroModules

final class HybridView: HybridViewSpec {
  typealias AllowedChildrenType = any View

  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  let view: NSView

  init(view: NSView) {
    self.view = view
    // The generated base initializer is empty. Wrapping this NSView cannot fail.
    try! super.init()
  }
}
