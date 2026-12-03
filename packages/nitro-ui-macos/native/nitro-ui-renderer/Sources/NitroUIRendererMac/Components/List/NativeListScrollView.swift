internal import AppKit
internal import Foundation
internal import NitroModules
internal import QuartzCore

final class NativeListDocumentView: FlippedView {
  override var isFlipped: Bool { true }
}

final class NativeListScrollView: NSScrollView, InteractionControllableView, TransformableView {
  private struct MeasuredExtent {
    let extent: Double
    let version: Double
    let crossAxisSize: CGFloat
  }

  var isUserInteractionEnabled: Bool = true
  var nitroTransform = NitroTransformState()

  private let docView = NativeListDocumentView(frame: .zero)
  private(set) var isHorizontal = false
  private(set) var crossAxisSize: CGFloat = 0
  private var estimatedItemSize: Double = 44.0
  private var contentPadding = NSEdgeInsets(top: 0, left: 0, bottom: 0, right: 0)
  private var anchorId: String?
  private var anchorAlignment: CGFloat = 0

  private var snapshot: NativeListSnapshot?
  private var fenwick = NativeListFenwickTree()
  private var measuredExtents: [String: MeasuredExtent] = [:]

  private var activeCells: [Int: NativeListCell] = [:]
  private var reusePools: [String: [NativeListCell]] = [:]
  private var outgoingCells: [NativeListCell] = []
  private var nextCellId = 0.0

  private var cellRenderer: (any Callback<(Double, any HybridViewSpec, String, Double), Void>)?
  private var onApplied: (any Callback<(), Void>)?
  private var applyGeneration = 0
  private var animationGeneration = 0

  private weak var bindingCell: NativeListCell?
  private var isSyncingVisibleCells = false
  private var isProgrammaticScroll = false
  private var hasScheduledSizeReposition = false
  private var lastSyncMainOffset: Double = 0

  private var boundsObserver: NSObjectProtocol?
  private var liveScrollStartObserver: NSObjectProtocol?
  private var liveScrollEndObserver: NSObjectProtocol?

  var isRefreshControlEnabled = false {
    didSet {
      updateRefreshElasticity()
      if isRefreshControlEnabled == false {
        pullOverscrollDistance = 0
        hasTriggeredRefreshInCurrentGesture = false
        onPullToRefreshProgress?(0)
      }
    }
  }
  var isRefreshing = false {
    didSet {
      if isRefreshing == false {
        hasTriggeredRefreshInCurrentGesture = false
      }
    }
  }
  var onPullToRefreshProgress: ((CGFloat) -> Void)?
  var onPullToRefreshTriggered: (() -> Void)?

  private var pullOverscrollDistance: CGFloat = 0
  private var hasTriggeredRefreshInCurrentGesture = false
  private static let pullToRefreshThreshold: CGFloat = 56

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    let clipView = FlippedClipView(frame: NSRect(origin: .zero, size: frameRect.size))
    clipView.drawsBackground = false
    clipView.postsBoundsChangedNotifications = true
    contentView = clipView
    documentView = docView

    drawsBackground = false
    borderType = .noBorder
    wantsLayer = true
    scrollerStyle = .overlay
    autohidesScrollers = true
    hasVerticalScroller = true
    hasHorizontalScroller = true
    automaticallyAdjustsContentInsets = false
    usesPredominantAxisScrolling = true

    boundsObserver = NotificationCenter.default.addObserver(
      forName: NSView.boundsDidChangeNotification,
      object: clipView,
      queue: nil
    ) { [weak self] _ in
      self?.handleClipViewBoundsChanged()
    }
    liveScrollStartObserver = NotificationCenter.default.addObserver(
      forName: NSScrollView.willStartLiveScrollNotification,
      object: self,
      queue: nil
    ) { [weak self] _ in
      guard let self, !self.isProgrammaticScroll else { return }
      self.anchorId = nil
      self.pullOverscrollDistance = 0
      self.hasTriggeredRefreshInCurrentGesture = false
    }
    liveScrollEndObserver = NotificationCenter.default.addObserver(
      forName: NSScrollView.didEndLiveScrollNotification,
      object: self,
      queue: nil
    ) { [weak self] _ in
      guard let self else { return }
      self.pullOverscrollDistance = 0
      self.hasTriggeredRefreshInCurrentGesture = false
      if !self.isRefreshing {
        self.onPullToRefreshProgress?(0)
      }
    }
  }

  deinit {
    if let boundsObserver {
      NotificationCenter.default.removeObserver(boundsObserver)
    }
    if let liveScrollStartObserver {
      NotificationCenter.default.removeObserver(liveScrollStartObserver)
    }
    if let liveScrollEndObserver {
      NotificationCenter.default.removeObserver(liveScrollEndObserver)
    }
    disposeAllCells()
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override var isFlipped: Bool { true }

  override func setFrameOrigin(_ newOrigin: NSPoint) {
    super.setFrameOrigin(newOrigin)
    applyNitroTransform()
  }

  override func setFrameSize(_ newSize: NSSize) {
    super.setFrameSize(newSize)
    applyNitroTransform()
  }

  override func layout() {
    super.layout()
    applyNitroTransform()
  }

  override func viewDidMoveToSuperview() {
    super.viewDidMoveToSuperview()
    applyNitroTransform()
  }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    applyNitroTransform()
  }

  override func viewWillDraw() {
    super.viewWillDraw()
    applyNitroTransform()
  }

  func applyNitroTransform() {
    if !wantsLayer { wantsLayer = true }
    guard let layer = self.layer else { return }
    let target = nitroTransform.makeCATransform3D(for: bounds.size)
    if !NitroAnimationRegistry.hasActiveAnimation(on: layer, keyPath: "transform"),
       CATransform3DEqualToTransform(layer.transform, target) {
      return
    }
    NitroAnimationContext.performWithoutImplicitAnimations {
      layer.transform = target
    }
  }

  override func hitTest(_ point: NSPoint) -> NSView? {
    guard isUserInteractionEnabled, !isHidden, alphaValue > 0.01 else {
      return nil
    }
    guard let localPoint = NitroViewGeometry.convertFromSuperview(point, in: self) else {
      return nil
    }
    guard bounds.contains(localPoint) else {
      return nil
    }
    for subview in subviews.reversed() {
      if let hit = subview.hitTest(localPoint) {
        return hit
      }
    }
    return self
  }

  override func scrollWheel(with event: NSEvent) {
    guard isUserInteractionEnabled else {
      nextResponder?.scrollWheel(with: event)
      return
    }
    let docSize = docView.frame.size
    let visibleSize = contentView.bounds.size
    let canScrollVertically = !isHorizontal && (docSize.height > visibleSize.height + 0.5 || isRefreshControlEnabled)
    let canScrollHorizontally = isHorizontal && docSize.width > visibleSize.width + 0.5

    let deltaX = event.scrollingDeltaX
    let deltaY = event.scrollingDeltaY
    let verticalDominant = abs(deltaY) >= abs(deltaX)

    // Forward scroll events along the non-scrollable axis to enclosing scroll views.
    if verticalDominant && !canScrollVertically {
      nextResponder?.scrollWheel(with: event)
      return
    }
    if !verticalDominant && !canScrollHorizontally {
      nextResponder?.scrollWheel(with: event)
      return
    }

    // Trackpad pull-to-refresh overscroll at top of vertical lists.
    if isRefreshControlEnabled && !isHorizontal && verticalDominant {
      handlePullToRefreshScrollEvent(event, deltaY: deltaY)
    }

    // For non-trackpad discrete wheel events at a scroll boundary, chain to an outer scroll view.
    if event.phase.isEmpty && event.momentumPhase.isEmpty {
      let origin = contentView.bounds.origin
      if verticalDominant {
        let maxY = max(0, docSize.height - visibleSize.height)
        let allowTopOverscroll = isRefreshControlEnabled && deltaY > 0
        if (!allowTopOverscroll && deltaY > 0 && origin.y <= 0.5) || (deltaY < 0 && origin.y >= maxY - 0.5) {
          nextResponder?.scrollWheel(with: event)
          return
        }
      } else {
        let maxX = max(0, docSize.width - visibleSize.width)
        if (deltaX > 0 && origin.x <= 0.5) || (deltaX < 0 && origin.x >= maxX - 0.5) {
          nextResponder?.scrollWheel(with: event)
          return
        }
      }
    }

    anchorId = nil
    super.scrollWheel(with: event)
  }

  private func updateRefreshElasticity() {
    verticalScrollElasticity = (isRefreshControlEnabled && !isHorizontal) ? .allowed : .automatic
  }

  private func handlePullToRefreshScrollEvent(_ event: NSEvent, deltaY: CGFloat) {
    let isTrackpadPhase = !event.phase.isEmpty || event.hasPreciseScrollingDeltas
    guard isTrackpadPhase else { return }

    if event.phase == .began {
      pullOverscrollDistance = 0
      hasTriggeredRefreshInCurrentGesture = false
    }

    if event.phase == .ended || event.phase == .cancelled {
      pullOverscrollDistance = 0
      hasTriggeredRefreshInCurrentGesture = false
      if !isRefreshing {
        onPullToRefreshProgress?(0)
      }
      return
    }

    // Ignore post-release momentum when evaluating pull-to-refresh.
    guard event.momentumPhase.isEmpty else { return }

    let atTop = contentView.bounds.origin.y <= 0.5
    if atTop && deltaY > 0 {
      let elasticOverscroll = max(0, -contentView.bounds.origin.y)
      pullOverscrollDistance = max(pullOverscrollDistance + deltaY, elasticOverscroll)
      evaluatePullOverscroll(pullOverscrollDistance)
    } else if pullOverscrollDistance > 0 {
      pullOverscrollDistance = max(0, pullOverscrollDistance + deltaY)
      if !isRefreshing {
        onPullToRefreshProgress?(min(1, pullOverscrollDistance / Self.pullToRefreshThreshold))
      }
    }
  }

  private func evaluatePullOverscroll(_ overscroll: CGFloat) {
    let progress = min(1, max(0, overscroll / Self.pullToRefreshThreshold))
    onPullToRefreshProgress?(progress)
    if overscroll >= Self.pullToRefreshThreshold && !isRefreshing && !hasTriggeredRefreshInCurrentGesture {
      hasTriggeredRefreshInCurrentGesture = true
      onPullToRefreshTriggered?()
    }
  }

  func setHorizontal(_ horizontal: Bool) {
    isHorizontal = horizontal
    updateRefreshElasticity()
  }

  func setAnchorItemId(_ id: String?, alignment: CGFloat) {
    anchorAlignment = alignment
    anchorId = id
  }

  func disconnectRenderer() {
    anchorId = nil
    applyGeneration += 1
    animationGeneration += 1
    cellRenderer = nil
    onApplied = nil
    snapshot = nil
  }

  func updateFrame(_ frame: CGRect, estimatedItemSize: Double, contentPadding: NSEdgeInsets) -> Bool {
    let previousEstimate = self.estimatedItemSize
    self.estimatedItemSize = estimatedItemSize
    let paddingChanged =
      self.contentPadding.top != contentPadding.top
      || self.contentPadding.left != contentPadding.left
      || self.contentPadding.bottom != contentPadding.bottom
      || self.contentPadding.right != contentPadding.right
    self.contentPadding = contentPadding

    let availableSize = isHorizontal
      ? frame.height - contentPadding.top - contentPadding.bottom
      : frame.width - contentPadding.left - contentPadding.right
    let nextCrossAxisSize = max(0, availableSize)
    let crossAxisChanged = abs(crossAxisSize - nextCrossAxisSize) > 0.001
    crossAxisSize = nextCrossAxisSize

    if self.frame != frame {
      NitroAnimationContext.performWithoutImplicitAnimations {
        self.frame = frame
      }
    }

    if previousEstimate != estimatedItemSize, let snapshot {
      rebuildFenwickForUnmeasured(snapshot: snapshot)
    }

    return crossAxisChanged || paddingChanged
  }

  func apply(_ update: NativeListUpdate, crossAxisChanged: Bool) {
    applyGeneration += 1
    let generation = applyGeneration
    cancelOutgoingAnimations()

    switch update {
    case .clear:
      snapshot = nil
      cellRenderer = nil
      onApplied = nil
      anchorId = nil
      measuredExtents.removeAll()
      fenwick = NativeListFenwickTree()
      disposeAllCells()
      updateDocumentSize()
      scrollProgrammatically(to: .zero)
      return

    case .snapshot(let target, let shouldAnimate, let renderer, let completion):
      let previousSnapshot = snapshot
      snapshot = target
      cellRenderer = renderer
      onApplied = completion

      let reduceMotion = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
      let animate = shouldAnimate && !reduceMotion && previousSnapshot != nil

      // Save frames and references of currently active cells before rebuilding.
      var oldCellsById: [String: NativeListCell] = [:]
      var oldFramesById: [String: NSRect] = [:]
      oldCellsById.reserveCapacity(activeCells.count)
      oldFramesById.reserveCapacity(activeCells.count)
      for cell in activeCells.values {
        if let id = cell.itemId {
          oldCellsById[id] = cell
          oldFramesById[id] = cell.cellView.frame
        } else {
          recycleCell(cell)
        }
      }
      activeCells.removeAll(keepingCapacity: true)

      // Rebuild Fenwick tree for the new snapshot in O(N).
      let itemCount = target.items.count
      var extents = [Double](repeating: estimatedItemSize, count: itemCount)
      let hasMeasured = !measuredExtents.isEmpty
      for i in 0 ..< itemCount {
        let item = target.items[i]
        if let explicit = explicitMainExtent(for: item) {
          extents[i] = explicit
        } else if hasMeasured, let cached = measuredExtents[item.id] {
          // Reuse cached measurement as initial extent (re-measured on bind if version/crossAxis changed).
          extents[i] = cached.extent
        }
      }
      fenwick = NativeListFenwickTree(values: extents)
      updateDocumentSize()

      if anchorId != nil {
        scrollToAnchorOffsetOnly()
      } else {
        clampScrollOriginIfNeeded()
      }

      let range = desiredCellRange()

      // Partition previously active cells into kept, outgoing (deleted), or recycled.
      var animatingOutgoing: [NativeListCell] = []
      var keptCellByNewIndex: [Int: NativeListCell] = [:]
      for (id, cell) in oldCellsById {
        if let newIndex = target.indices[id] {
          let newItem = target.items[newIndex]
          if let range, range.contains(newIndex), cell.itemType == newItem.type {
            keptCellByNewIndex[newIndex] = cell
          } else {
            recycleCell(cell)
          }
        } else {
          if animate {
            animatingOutgoing.append(cell)
          } else {
            recycleCell(cell)
          }
        }
      }

      var insertedCells: [NativeListCell] = []
      var movedCells: [(cell: NativeListCell, from: NSRect, to: NSRect)] = []

      CATransaction.begin()
      CATransaction.setDisableActions(true)

      if let range {
        isSyncingVisibleCells = true
        for index in range {
          let item = target.items[index]
          let cell: NativeListCell
          let isNewInSnapshot = previousSnapshot?.indices[item.id] == nil
          if let kept = keptCellByNewIndex[index] {
            cell = kept
            activeCells[index] = cell
            let needsRebind =
              crossAxisChanged
              || cell.boundVersion != item.version
              || cell.boundIndex != index
              || cell.boundCrossAxisSize != crossAxisSize
              || cell.boundExplicitWidth != item.width
              || cell.boundExplicitHeight != item.height
            if needsRebind {
              bind(cell, item: item, index: index)
            }
          } else {
            cell = dequeueCell(for: item.type)
            if cell.cellView.superview !== docView {
              docView.addSubview(cell.cellView)
            }
            activeCells[index] = cell
            bind(cell, item: item, index: index)
            if animate && isNewInSnapshot {
              insertedCells.append(cell)
            }
          }
        }
        isSyncingVisibleCells = false
      }

      updateDocumentSize()

      // Re-align anchor once if binding updated any cell's measured height/width.
      if anchorId != nil {
        scrollToAnchorOffsetOnly()
        ensureVisibleCellsBoundWithoutAnimation()
      } else {
        clampScrollOriginIfNeeded()
      }

      // Compute final frames and check whether any visible cell moved.
      for (index, cell) in activeCells {
        let item = target.items[index]
        let targetFrame = frameForItem(at: index, item: item)
        if animate, let oldFrame = oldFramesById[item.id], oldFrame != targetFrame {
          cell.cellView.frame = oldFrame
          movedCells.append((cell: cell, from: oldFrame, to: targetFrame))
        } else {
          cell.cellView.frame = targetFrame
        }
      }
      for cell in insertedCells {
        cell.cellView.alphaValue = 0
      }

      CATransaction.commit()

      // Prune measured extents for deleted items when the map grows noticeably.
      if measuredExtents.count > max(256, target.items.count) {
        measuredExtents = measuredExtents.filter { target.indices[$0.key] != nil }
      }

      let hasAnimations = animate && (!animatingOutgoing.isEmpty || !insertedCells.isEmpty || !movedCells.isEmpty)
      if hasAnimations {
        outgoingCells = animatingOutgoing
        animationGeneration += 1
        let expectedAnimGen = animationGeneration
        NSAnimationContext.runAnimationGroup({ context in
          context.duration = 0.20
          context.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
          context.allowsImplicitAnimation = true
          for cell in animatingOutgoing {
            cell.cellView.animator().alphaValue = 0
          }
          for cell in insertedCells {
            cell.cellView.animator().alphaValue = 1
          }
          for move in movedCells {
            move.cell.cellView.animator().frame = move.to
          }
        }, completionHandler: { [weak self] in
          DispatchQueue.main.async {
            guard let self, self.animationGeneration == expectedAnimGen else { return }
            let toRecycle = self.outgoingCells
            self.outgoingCells.removeAll()
            for cell in toRecycle {
              self.recycleCell(cell)
            }
            self.snapshotApplied(generation: generation)
          }
        })
      } else {
        snapshotApplied(generation: generation)
      }
    }
  }

  func updateContentLayout(crossAxisChanged: Bool) {
    guard let snapshot else {
      updateDocumentSize()
      return
    }
    if crossAxisChanged {
      CATransaction.begin()
      CATransaction.setDisableActions(true)
      isSyncingVisibleCells = true
      for (index, cell) in activeCells {
        guard index < snapshot.items.count else { continue }
        let item = snapshot.items[index]
        bind(cell, item: item, index: index)
      }
      isSyncingVisibleCells = false
      updateDocumentSize()
      CATransaction.commit()
    }
    if anchorId != nil {
      alignToAnchorIfNeeded(allowFollowUp: true)
    } else {
      clampScrollOriginIfNeeded()
      syncVisibleCells()
    }
  }

  func contentSizeChanged(in cell: NativeListCell, from previousSize: CGSize, to size: CGSize) {
    guard bindingCell !== cell else { return }
    let mainAxisChanged = isHorizontal ? abs(size.width - previousSize.width) > 0.25 : abs(size.height - previousSize.height) > 0.25
    guard mainAxisChanged else { return }
    guard let index = cell.boundIndex,
          activeCells[index] === cell,
          let snapshot,
          index < snapshot.items.count else { return }
    let item = snapshot.items[index]
    guard explicitMainExtent(for: item) == nil else { return }
    let newExtent = max(0.0, Double(isHorizontal ? size.width : size.height))
    let oldExtent = fenwick.values[index]
    guard abs(newExtent - oldExtent) > 0.25 else { return }

    measuredExtents[item.id] = MeasuredExtent(
      extent: newExtent,
      version: item.version,
      crossAxisSize: crossAxisSize
    )
    fenwick.set(at: index, to: newExtent)

    guard !hasScheduledSizeReposition else { return }
    hasScheduledSizeReposition = true
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.hasScheduledSizeReposition = false
      self.updateDocumentSize()
      if self.anchorId != nil {
        self.alignToAnchorIfNeeded(allowFollowUp: false)
      } else {
        self.syncVisibleCells()
      }
    }
  }

  // MARK: - Scrolling & Visible Cell Sync

  private func handleClipViewBoundsChanged() {
    if !isProgrammaticScroll {
      if let vScroller = verticalScroller, vScroller.hitPart != .noPart {
        anchorId = nil
      }
      if let hScroller = horizontalScroller, hScroller.hitPart != .noPart {
        anchorId = nil
      }
      if isRefreshControlEnabled && !isHorizontal {
        let originY = contentView.bounds.origin.y
        if originY < 0 {
          evaluatePullOverscroll(-originY)
        } else if pullOverscrollDistance == 0 && !isRefreshing {
          hasTriggeredRefreshInCurrentGesture = false
          onPullToRefreshProgress?(0)
        }
      }
    }
    guard !isSyncingVisibleCells else { return }
    syncVisibleCells()
  }

  func scrollToOffsetProgrammatically(_ point: CGPoint) {
    anchorId = nil
    scrollProgrammatically(to: point)
    syncVisibleCells()
  }

  private func scrollProgrammatically(to point: CGPoint) {
    let clamped = clampedScrollOrigin(for: point)
    guard contentView.bounds.origin != clamped else { return }
    isProgrammaticScroll = true
    contentView.scroll(to: clamped)
    reflectScrolledClipView(contentView)
    isProgrammaticScroll = false
  }

  private func clampScrollOriginIfNeeded() {
    let current = contentView.bounds.origin
    let clamped = clampedScrollOrigin(for: current)
    if abs(current.x - clamped.x) > 0.5 || abs(current.y - clamped.y) > 0.5 {
      scrollProgrammatically(to: clamped)
    }
  }

  private func clampedScrollOrigin(for point: CGPoint) -> CGPoint {
    let maxOffset = maxScrollOffset
    return CGPoint(
      x: min(max(0, point.x), maxOffset.x),
      y: min(max(0, point.y), maxOffset.y)
    )
  }

  var maxScrollOffset: CGPoint {
    let docSize = docView.frame.size
    let visSize = contentView.bounds.size
    return CGPoint(
      x: max(0, docSize.width - visSize.width),
      y: max(0, docSize.height - visSize.height)
    )
  }

  private func syncVisibleCells() {
    guard let snapshot, !snapshot.items.isEmpty else { return }
    guard bounds.width > 0 && bounds.height > 0 else { return }
    guard !isSyncingVisibleCells else { return }

    isSyncingVisibleCells = true
    CATransaction.begin()
    CATransaction.setDisableActions(true)

    let range = desiredCellRange()
    let visibleStartOrigin = mainAxisOffset(of: contentView.bounds.origin)
    var aboveViewportDelta: Double = 0

    // 1. Recycle cells outside desired range.
    if let range {
      var indicesToRemove: [Int] = []
      for index in activeCells.keys where !range.contains(index) {
        indicesToRemove.append(index)
      }
      for index in indicesToRemove {
        if let cell = activeCells.removeValue(forKey: index) {
          recycleCell(cell)
        }
      }
    } else {
      for cell in activeCells.values {
        recycleCell(cell)
      }
      activeCells.removeAll(keepingCapacity: true)
    }

    // 2. Bind newly entering cells and measure their actual extent.
    var extentChanged = false
    if let range {
      for index in range {
        let item = snapshot.items[index]
        if activeCells[index] != nil {
          continue
        }
        let oldExtent = fenwick.values[index]
        let itemOriginBefore = leadingPadding + fenwick.prefixSum(before: index)
        let cell = dequeueCell(for: item.type)
        if cell.cellView.superview !== docView {
          docView.addSubview(cell.cellView)
        }
        activeCells[index] = cell
        let measuredDelta = bind(cell, item: item, index: index)
        if abs(measuredDelta) > 0.25 {
          extentChanged = true
          // Preserve visual scroll position when a row strictly above the visible viewport changes size.
          if anchorId == nil && visibleStartOrigin > 1.0 && (itemOriginBefore + oldExtent) <= visibleStartOrigin {
            aboveViewportDelta += measuredDelta
          }
        }
      }
    }

    if extentChanged {
      updateDocumentSize()
      if abs(aboveViewportDelta) > 0.25 {
        var nextOrigin = contentView.bounds.origin
        if isHorizontal {
          nextOrigin.x += CGFloat(aboveViewportDelta)
        } else {
          nextOrigin.y += CGFloat(aboveViewportDelta)
        }
        scrollProgrammatically(to: nextOrigin)
      }
    }

    // 3. Position all active cells accurately in O(visible).
    if let range {
      var cursor = leadingPadding + fenwick.prefixSum(before: range.lowerBound)
      for index in range {
        let extent = fenwick.values[index]
        if let cell = activeCells[index] {
          let item = snapshot.items[index]
          let frame = makeCellFrame(mainOrigin: cursor, mainExtent: extent, item: item)
          if cell.cellView.frame != frame {
            cell.cellView.frame = frame
          }
        }
        cursor += extent
      }
    }

    CATransaction.commit()
    lastSyncMainOffset = visibleStartOrigin - leadingPadding
    isSyncingVisibleCells = false
  }

  private func ensureVisibleCellsBoundWithoutAnimation() {
    guard let snapshot, !snapshot.items.isEmpty else { return }
    guard let range = desiredCellRange() else { return }
    isSyncingVisibleCells = true
    var extentChanged = false
    for index in range where activeCells[index] == nil {
      let item = snapshot.items[index]
      let cell = dequeueCell(for: item.type)
      if cell.cellView.superview !== docView {
        docView.addSubview(cell.cellView)
      }
      activeCells[index] = cell
      let delta = bind(cell, item: item, index: index)
      if abs(delta) > 0.25 {
        extentChanged = true
      }
    }
    if extentChanged {
      updateDocumentSize()
    }
    isSyncingVisibleCells = false
  }

  private func alignToAnchorIfNeeded(allowFollowUp: Bool) {
    guard anchorId != nil else { return }
    guard scrollToAnchorOffsetOnly() else { return }
    syncVisibleCells()
    if allowFollowUp && anchorId != nil {
      // One follow-up pass after self-sizing newly visible cells at the anchor target.
      if scrollToAnchorOffsetOnly() {
        syncVisibleCells()
      }
    }
  }

  @discardableResult
  private func scrollToAnchorOffsetOnly() -> Bool {
    guard let anchorId,
          let snapshot,
          bounds.width > 0,
          bounds.height > 0,
          let index = snapshot.indices[anchorId] else {
      return false
    }
    let itemOrigin = leadingPadding + fenwick.prefixSum(before: index)
    let itemExtent = fenwick.values[index]
    let desired: CGFloat
    let maxExtent: CGFloat
    if isHorizontal {
      let viewport = bounds.width - contentPadding.left - contentPadding.right
      let shift = (viewport - CGFloat(itemExtent)) * anchorAlignment
      if userInterfaceLayoutDirection == .rightToLeft {
        desired = CGFloat(itemOrigin + itemExtent) + contentPadding.right - bounds.width + shift
      } else {
        desired = CGFloat(itemOrigin) - contentPadding.left - shift
      }
      maxExtent = max(0, docView.frame.width - bounds.width)
    } else {
      let viewport = bounds.height - contentPadding.top - contentPadding.bottom
      let shift = (viewport - CGFloat(itemExtent)) * anchorAlignment
      desired = CGFloat(itemOrigin) - contentPadding.top - shift
      maxExtent = max(0, docView.frame.height - bounds.height)
    }
    let clamped = min(maxExtent, max(0, desired))
    let current = isHorizontal ? contentView.bounds.origin.x : contentView.bounds.origin.y
    let scale = window?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor ?? 2.0
    if abs(clamped - current) < (1.0 / scale) {
      return false
    }
    let nextOrigin = isHorizontal
      ? CGPoint(x: clamped, y: contentView.bounds.origin.y)
      : CGPoint(x: contentView.bounds.origin.x, y: clamped)
    scrollProgrammatically(to: nextOrigin)
    return true
  }

  // MARK: - Cell Binding & Recycling

  @discardableResult
  private func bind(_ cell: NativeListCell, item: ListItemDescriptor, index: Int) -> Double {
    bindingCell = cell
    defer { bindingCell = nil }

    var width = item.width
    var height = item.height
    if isHorizontal {
      height = height ?? Double(crossAxisSize)
    } else {
      width = width ?? Double(crossAxisSize)
    }

    cell.itemId = item.id
    cell.boundIndex = index
    cell.boundVersion = item.version
    cell.boundCrossAxisSize = crossAxisSize
    cell.boundExplicitWidth = item.width
    cell.boundExplicitHeight = item.height
    cell.scrollView = self
    cell.setLayoutConstraints(width: width, height: height)

    if let cellRenderer {
      let arguments: (Double, any HybridViewSpec, String, Double) = (
        cell.cellId,
        cell.container,
        item.id,
        Double(index)
      )
      do {
        try cellRenderer.callSync(arguments)
      } catch {
        UIErrorHandler.report(error)
      }
    }

    let previousExtent = fenwick.values[index]
    let nextExtent: Double
    if let explicit = explicitMainExtent(for: item) {
      nextExtent = explicit
    } else {
      let measuredSize = cell.contentHost.frame.size
      let measured = Double(isHorizontal ? measuredSize.width : measuredSize.height)
      if measured > 0 {
        nextExtent = measured
        measuredExtents[item.id] = MeasuredExtent(
          extent: measured,
          version: item.version,
          crossAxisSize: crossAxisSize
        )
      } else {
        nextExtent = previousExtent
      }
    }

    let delta = nextExtent - previousExtent
    if abs(delta) > 0.25 {
      fenwick.set(at: index, to: nextExtent)
    }
    return delta
  }

  private func dequeueCell(for itemType: String) -> NativeListCell {
    if var pool = reusePools[itemType], let reused = pool.popLast() {
      reusePools[itemType] = pool
      reused.cellView.alphaValue = 1
      reused.cellView.isHidden = false
      return reused
    }
    let cell = NativeListCell(cellId: nextCellId, itemType: itemType)
    nextCellId += 1
    return cell
  }

  private func recycleCell(_ cell: NativeListCell) {
    cell.resetForReuse()
    reusePools[cell.itemType, default: []].append(cell)
  }

  private func cancelOutgoingAnimations() {
    guard !outgoingCells.isEmpty else { return }
    animationGeneration += 1
    let toRecycle = outgoingCells
    outgoingCells.removeAll()
    for cell in toRecycle {
      recycleCell(cell)
    }
  }

  private func disposeAllCells() {
    for cell in activeCells.values {
      cell.dispose()
    }
    activeCells.removeAll()
    for cell in outgoingCells {
      cell.dispose()
    }
    outgoingCells.removeAll()
    for pool in reusePools.values {
      for cell in pool {
        cell.dispose()
      }
    }
    reusePools.removeAll()
  }

  private func snapshotApplied(generation: Int) {
    guard applyGeneration == generation else { return }
    let completion = onApplied
    onApplied = nil
    do {
      try completion?.callSync(())
    } catch {
      UIErrorHandler.report(error)
    }
  }

  // MARK: - Geometry Helpers

  private var leadingPadding: Double {
    Double(isHorizontal ? contentPadding.left : contentPadding.top)
  }

  private var trailingPadding: Double {
    Double(isHorizontal ? contentPadding.right : contentPadding.bottom)
  }

  private func explicitMainExtent(for item: ListItemDescriptor) -> Double? {
    isHorizontal ? item.width : item.height
  }

  private func mainAxisOffset(of origin: CGPoint) -> Double {
    Double(isHorizontal ? origin.x : origin.y)
  }

  private func updateDocumentSize() {
    let totalMain = CGFloat(leadingPadding + fenwick.total + trailingPadding)
    let docSize: NSSize
    if isHorizontal {
      let height = max(bounds.height, crossAxisSize + contentPadding.top + contentPadding.bottom)
      docSize = NSSize(width: max(bounds.width, totalMain), height: height)
    } else {
      let width = max(bounds.width, crossAxisSize + contentPadding.left + contentPadding.right)
      docSize = NSSize(width: width, height: max(bounds.height, totalMain))
    }
    if docView.frame.size != docSize {
      NitroAnimationContext.performWithoutImplicitAnimations {
        self.docView.frame = NSRect(origin: .zero, size: docSize)
      }
    }
  }

  private func rebuildFenwickForUnmeasured(snapshot: NativeListSnapshot) {
    let count = snapshot.items.count
    var extents = [Double](repeating: estimatedItemSize, count: count)
    for i in 0 ..< count {
      let item = snapshot.items[i]
      if let explicit = explicitMainExtent(for: item) {
        extents[i] = explicit
      } else if let cached = measuredExtents[item.id] {
        extents[i] = cached.extent
      }
    }
    fenwick = NativeListFenwickTree(values: extents)
    updateDocumentSize()
  }

  private func desiredCellRange() -> ClosedRange<Int>? {
    guard fenwick.count > 0 else { return nil }
    let visBounds = contentView.bounds
    let viewportMain = Double(isHorizontal ? visBounds.width : visBounds.height)
    guard viewportMain > 0 else { return nil }
    let visStart = Double(isHorizontal ? visBounds.minX : visBounds.minY) - leadingPadding
    let visEnd = visStart + viewportMain
    // During large single-frame jumps (e.g. fast programmatic scrub or scrollbar drag),
    // bind only the visible viewport so we don't pay extra React portal flushes for offscreen rows.
    let jumpDelta = abs(visStart - lastSyncMainOffset)
    let overscan: Double = jumpDelta > viewportMain * 0.6
      ? 0.0
      : min(120.0, max(64.0, viewportMain * 0.18))
    guard let first = fenwick.index(atOffset: max(0.0, visStart - overscan)),
          let last = fenwick.index(atOffset: max(0.0, visEnd + overscan)) else {
      return nil
    }
    let clampedFirst = max(0, first)
    let clampedLast = min(fenwick.count - 1, max(clampedFirst, last))
    return clampedFirst ... clampedLast
  }

  private func visibleViewportRange() -> ClosedRange<Int>? {
    guard fenwick.count > 0 else { return nil }
    let visBounds = contentView.bounds
    let viewportMain = Double(isHorizontal ? visBounds.width : visBounds.height)
    guard viewportMain > 0 else { return nil }
    let visStart = Double(isHorizontal ? visBounds.minX : visBounds.minY) - leadingPadding
    let visEnd = visStart + viewportMain
    if visEnd <= 0 || visStart >= fenwick.total {
      return nil
    }
    guard let first = fenwick.index(atOffset: max(0.0, visStart)),
          let last = fenwick.index(atOffset: max(0.0, min(fenwick.total - 0.001, visEnd))) else {
      return nil
    }
    return first ... max(first, last)
  }

  private func frameForItem(at index: Int, item: ListItemDescriptor) -> NSRect {
    let origin = leadingPadding + fenwick.prefixSum(before: index)
    let extent = fenwick.values[index]
    return makeCellFrame(mainOrigin: origin, mainExtent: extent, item: item)
  }

  private func makeCellFrame(mainOrigin: Double, mainExtent: Double, item: ListItemDescriptor) -> NSRect {
    if isHorizontal {
      let height = CGFloat(item.height ?? Double(crossAxisSize))
      return NSRect(
        x: CGFloat(mainOrigin),
        y: contentPadding.top,
        width: CGFloat(mainExtent),
        height: height
      )
    } else {
      let width = CGFloat(item.width ?? Double(crossAxisSize))
      return NSRect(
        x: contentPadding.left,
        y: CGFloat(mainOrigin),
        width: width,
        height: CGFloat(mainExtent)
      )
    }
  }

  // MARK: - Diagnostics

  func visibleAccessibilityRowViews() -> [NSView] {
    activeCells
      .sorted { $0.key < $1.key }
      .map(\.value.cellView)
      .filter { !$0.isHidden }
  }

  func inspectMetrics(hasRefreshControl: Bool, isRefreshing: Bool) -> NitroListMetrics {
    let pooled = reusePools.values.reduce(0) { $0 + $1.count }
    let visible = visibleViewportRange()
    var blankCount = 0
    if let visible {
      for index in visible {
        guard let cell = activeCells[index],
              cell.cellView.superview === docView,
              !cell.cellView.isHidden,
              cell.cellView.frame.width > 0,
              cell.cellView.frame.height > 0 else {
          blankCount += 1
          continue
        }
      }
    }
    return NitroListMetrics(
      totalItemCount: snapshot?.items.count ?? 0,
      activeCellCount: activeCells.count,
      pooledCellCount: pooled,
      isHorizontal: isHorizontal,
      scrollOffset: contentView.bounds.origin,
      maxScrollOffset: maxScrollOffset,
      contentSize: docView.frame.size,
      viewportSize: contentView.bounds.size,
      visibleRange: visible,
      isRefreshing: isRefreshing,
      hasRefreshControl: hasRefreshControl,
      blankVisibleRowCount: blankCount
    )
  }
}
