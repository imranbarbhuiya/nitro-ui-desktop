internal import AppKit
internal import NitroModules

final class HybridMaskedView: HybridMaskedViewSpec {
  typealias AllowedChildrenType = any View

  let view = FlippedView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  override init() throws {
    throw RuntimeError("MaskedView is not implemented on macOS yet.")
  }
}
