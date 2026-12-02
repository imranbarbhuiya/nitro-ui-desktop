internal import AppKit
internal import NitroModules

final class HybridScrollView: HybridScrollViewSpec {
  typealias AllowedChildrenType = any HybridScrollViewContentSpec

  let view = FlippedView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var showsVerticalScrollIndicator: Bool {
    get { fatalError("ScrollView is not implemented on macOS yet.") }
    set { fatalError("ScrollView is not implemented on macOS yet.") }
  }

  var showsHorizontalScrollIndicator: Bool {
    get { fatalError("ScrollView is not implemented on macOS yet.") }
    set { fatalError("ScrollView is not implemented on macOS yet.") }
  }

  var contentInsetAdjustmentBehavior: ContentInsetAdjustmentBehavior {
    get { fatalError("ScrollView is not implemented on macOS yet.") }
    set { fatalError("ScrollView is not implemented on macOS yet.") }
  }

  var isNestedScrollingEnabled: Bool? {
    get { fatalError("ScrollView is not implemented on macOS yet.") }
    set { fatalError("ScrollView is not implemented on macOS yet.") }
  }

  override init() throws {
    throw RuntimeError("ScrollView is not implemented on macOS yet.")
  }
}

final class HybridScrollViewContent: HybridScrollViewContentSpec {
  typealias AllowedChildrenType = any View

  let view = FlippedView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  override init() throws {
    throw RuntimeError("ScrollViewContent is not implemented on macOS yet.")
  }
}
