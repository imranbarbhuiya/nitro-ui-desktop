internal import AppKit
internal import NitroModules

final class HybridListView: HybridListViewSpec {
  typealias AllowedChildrenType = Never

  let view = FlippedView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var showsVerticalScrollIndicator: Bool {
    get { fatalError("ListView is not implemented on macOS yet.") }
    set { fatalError("ListView is not implemented on macOS yet.") }
  }

  var showsHorizontalScrollIndicator: Bool {
    get { fatalError("ListView is not implemented on macOS yet.") }
    set { fatalError("ListView is not implemented on macOS yet.") }
  }

  init(queueMicrotask: any Callback<(any Callback<(), Void>), Void>) throws {
    throw RuntimeError("ListView is not implemented on macOS yet.")
  }

  func setHorizontal(horizontal: Bool) throws {
    throw RuntimeError("ListView is not implemented on macOS yet.")
  }

  func setRefreshControl(
    onRefresh: any Callback<(), Void>,
    refreshing: Bool,
    offset: Double,
    tint: Double?
  ) throws {
    throw RuntimeError("ListView is not implemented on macOS yet.")
  }

  func clearRefreshControl() throws {
    throw RuntimeError("ListView is not implemented on macOS yet.")
  }

  func setEstimatedItemSize(size: Double?) throws {
    throw RuntimeError("ListView is not implemented on macOS yet.")
  }

  func setAnchorItemId(id: String?, alignment: Double?) throws {
    throw RuntimeError("ListView is not implemented on macOS yet.")
  }

  func setContentPadding(padding: EdgeInsets) throws {
    throw RuntimeError("ListView is not implemented on macOS yet.")
  }

  func applySnapshot(
    items: [ListItemDescriptor],
    animated: Bool,
    renderer: any Callback<(Double, any HybridViewSpec, String, Double), Void>,
    onApplied: any Callback<(), Void>
  ) throws {
    throw RuntimeError("ListView is not implemented on macOS yet.")
  }

  func clearDataSource() throws {
    throw RuntimeError("ListView is not implemented on macOS yet.")
  }
}
