internal import AppKit
internal import NitroModules

final class HybridListView: HybridListViewSpec {
  typealias AllowedChildrenType = Never

  let view = NativeListView(frame: .zero)
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private static let defaultEstimatedItemSize = 44.0
  private var estimatedItemSize = defaultEstimatedItemSize
  private var contentPadding = NSEdgeInsets(top: 0, left: 0, bottom: 0, right: 0)
  private var onRefresh: (any Callback<(), Void>)?
  private var pendingUpdate: NativeListUpdate?
  private let queueMicrotask: any Callback<any Callback<(), Void>, Void>
  private var isApplyScheduled = false
  private lazy var applyUpdates: any Callback<(), Void> = .native { [weak self] in
    self?.applyPendingUpdates()
  }

  var showsVerticalScrollIndicator: Bool {
    get { view.scrollView.hasVerticalScroller }
    set { view.scrollView.hasVerticalScroller = newValue }
  }

  var showsHorizontalScrollIndicator: Bool {
    get { view.scrollView.hasHorizontalScroller }
    set { view.scrollView.hasHorizontalScroller = newValue }
  }

  init(queueMicrotask: any Callback<any Callback<(), Void>, Void>) throws {
    self.queueMicrotask = queueMicrotask
    try super.init()
    view.onLayoutNeeded = { [weak self] in
      do {
        try self?.scheduleApply()
      } catch {
        UIErrorHandler.report(error)
      }
    }
    view.onRefreshTriggered = { [weak self] in
      do {
        try self?.onRefresh?.callSync(())
      } catch {
        UIErrorHandler.report(error)
      }
    }
  }

  func setOnScroll(callback: (any Callback<ScrollEvent, Void>)?) throws {
    view.scrollView.onScroll = callback
  }

  func dispose() {
    pendingUpdate = nil
    onRefresh = nil
    view.disconnectFromJS()
    view.clearRefreshIndicator()
  }

  func setHorizontal(horizontal: Bool) throws {
    view.scrollView.setHorizontal(horizontal)
  }

  func setAnchorItemId(id: String?, alignment: Double?) throws {
    let fraction = CGFloat(alignment ?? 0)
    view.scrollView.setAnchorItemId(id, alignment: fraction)
    // This runs inside a React commit, where binding rows with `flushSync` is not allowed.
    try scheduleApply()
  }

  /// Configures macOS trackpad pull-to-refresh overscroll and a native `NSProgressIndicator`
  /// overlay on vertical lists, firing `onRefresh` when pulled past the overscroll threshold.
  func setRefreshControl(
    onRefresh: any Callback<(), Void>,
    refreshing: Bool,
    offset: Double,
    tint: Double?
  ) throws {
    guard view.scrollView.isHorizontal == false else { return }
    guard offset.isFinite else {
      throw RuntimeError("List refresh indicator offset must be finite.")
    }
    let tintColor: NSColor?
    if let tint {
      guard let rgba = UInt32(exactly: tint) else {
        throw RuntimeError("Invalid refresh indicator color.")
      }
      tintColor = NSColor(rgba: rgba)
    } else {
      tintColor = nil
    }
    self.onRefresh = onRefresh
    view.updateRefreshIndicator(
      configured: true,
      refreshing: refreshing,
      offset: CGFloat(offset),
      tint: tintColor
    )
  }

  func clearRefreshControl() throws {
    onRefresh = nil
    view.clearRefreshIndicator()
  }

  func setEstimatedItemSize(size: Double?) throws {
    let estimate = size ?? Self.defaultEstimatedItemSize
    // An estimate of 0 would put every unmeasured row in view at once.
    guard estimate.isFinite, estimate > 0 else {
      throw RuntimeError("List estimatedItemSize must be a positive, finite number.")
    }
    guard estimatedItemSize != estimate else { return }
    estimatedItemSize = estimate
    try scheduleApply()
  }

  func setContentPadding(padding: EdgeInsets) throws {
    guard padding.top.isFinite, padding.top >= 0,
          padding.right.isFinite, padding.right >= 0,
          padding.bottom.isFinite, padding.bottom >= 0,
          padding.left.isFinite, padding.left >= 0 else {
      throw RuntimeError("List contentPadding edges must be finite and non-negative.")
    }
    let insets = NSEdgeInsets(
      top: CGFloat(padding.top),
      left: CGFloat(padding.left),
      bottom: CGFloat(padding.bottom),
      right: CGFloat(padding.right)
    )
    let unchanged =
      contentPadding.top == insets.top
      && contentPadding.left == insets.left
      && contentPadding.bottom == insets.bottom
      && contentPadding.right == insets.right
    guard !unchanged else { return }
    contentPadding = insets
    try scheduleApply()
  }

  func applySnapshot(
    items: [ListItemDescriptor],
    animated: Bool,
    renderer: any Callback<(Double, any HybridViewSpec, String, Double), Void>,
    onApplied: any Callback<(), Void>
  ) throws {
    let snapshot = NativeListSnapshot(items: items)
    pendingUpdate = .snapshot(snapshot, animated: animated, renderer: renderer, onApplied: onApplied)
    try scheduleApply()
  }

  func clearDataSource() throws {
    view.scrollView.disconnectRenderer()
    pendingUpdate = .clear
    try scheduleApply()
  }

  func setFrame(frame: Frame) throws {
    let rect = NSRect(x: frame.x, y: frame.y, width: frame.width, height: frame.height)
    let unchanged = view.frame == rect && view.scrollView.frame.size == rect.size
    let baseView: any View = self
    try baseView.setFrame(frame: frame)
    if !unchanged {
      try scheduleApply()
    }
  }

  private func scheduleApply() throws {
    guard isApplyScheduled == false else { return }
    isApplyScheduled = true
    do {
      try queueMicrotask.callSync(applyUpdates)
    } catch {
      isApplyScheduled = false
      throw error
    }
  }

  private func applyPendingUpdates() {
    let scrollView = view.scrollView
    // A row render that changes the list's props schedules this while the list is still binding
    // that row. Applying now would rebuild the rows the bind loop is walking.
    guard !scrollView.isBindingRow && !scrollView.isSyncingVisibleCells else {
      DispatchQueue.main.async { [weak self] in
        self?.applyPendingUpdates()
      }
      return
    }
    isApplyScheduled = false
    let crossAxisChanged = scrollView.updateFrame(
      view.bounds,
      estimatedItemSize: estimatedItemSize,
      contentPadding: contentPadding
    )
    if let update = pendingUpdate {
      pendingUpdate = nil
      scrollView.apply(update, crossAxisChanged: crossAxisChanged)
    } else {
      scrollView.updateContentLayout(crossAxisChanged: crossAxisChanged)
    }
  }
}
