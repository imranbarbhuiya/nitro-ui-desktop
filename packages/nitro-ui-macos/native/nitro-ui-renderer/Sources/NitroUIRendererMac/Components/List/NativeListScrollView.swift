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
  var nitroTransform = NitroTransformState() {
    didSet {
      if !nitroTransform.isIdentity {
        hasAppliedNonIdentityTransform = true
      }
    }
  }
  private var hasAppliedNonIdentityTransform = false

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
  /// Whether a row's renderer is running, which can call back into the list.
  var isBindingRow: Bool { bindingCell != nil }
  private var isSyncingVisibleCells = false
  private var isProgrammaticScroll = false
  private var didSyncDuringProgrammaticScroll = false
  private var hasScheduledSizeReposition = false
  private var lastSyncMainOffset: Double = 0
  private var lastSyncedRange: ClosedRange<Int>?

  private var boundsObserver: NSObjectProtocol?
  private var liveScrollStartObserver: NSObjectProtocol?
  private var liveScrollEndObserver: NSObjectProtocol?
  private var gestureRouter = NitroScrollGestureRouter()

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
  private static let pullToRefreshThreshold: CGFloat = 120
  /// Most bind passes per sync. Each pass binds the rows the previous pass's measurements brought
  /// into the viewport, and stops once none are missing. After a jump, rows at the top of the
  /// viewport that measure shorter pull later rows up, so a pass can add as little as one row.
  private static let maxBindPasses = 16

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
    if nitroTransform.isIdentity
      && !hasAppliedNonIdentityTransform
      && !NitroAnimationContext.isAnimating
      && !NitroAnimationRegistry.hasAnyActiveAnimations {
      return
    }
    if !wantsLayer { wantsLayer = true }
    guard let layer = self.layer else { return }
    let target = nitroTransform.makeCATransform3D(for: bounds.size)
    hasAppliedNonIdentityTransform = !nitroTransform.isIdentity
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

    if let routed = gestureRouter.route(
      event,
      canScrollVertically: canScrollVertically,
      canScrollHorizontally: canScrollHorizontally
    ) {
      for routedEvent in routed.events {
        switch routed.target {
        case .this:
          // Trackpad pull-to-refresh overscroll at top of vertical lists.
          if isRefreshControlEnabled && !isHorizontal {
            handlePullToRefreshScrollEvent(routedEvent, deltaY: routedEvent.scrollingDeltaY)
          }
          anchorId = nil
          super.scrollWheel(with: routedEvent)
        case .enclosing:
          nextResponder?.scrollWheel(with: routedEvent)
        }
      }
      return
    }

    // A mouse wheel has no gestures, so each event picks its own scroll view.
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

    // At a scroll boundary, chain to an outer scroll view.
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

    anchorId = nil
    super.scrollWheel(with: event)
  }

  private func updateRefreshElasticity() {
    verticalScrollElasticity = (isRefreshControlEnabled && !isHorizontal) ? .allowed : .automatic
  }

  private func handlePullToRefreshScrollEvent(_ event: NSEvent, deltaY: CGFloat) {
    // Momentum and phaseless wheel events never pull, so a flick to the top doesn't refresh.
    guard !event.phase.isEmpty else { return }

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

    let atTop = contentView.bounds.origin.y <= 0.5
    if atTop && deltaY > 0 {
      pullOverscrollDistance += deltaY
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
    if isHorizontal != horizontal {
      lastSyncedRange = nil
    }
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
    lastSyncedRange = nil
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
      lastSyncedRange = nil
      NitroAnimationContext.performWithoutImplicitAnimations {
        self.frame = frame
      }
    }

    if crossAxisChanged || paddingChanged {
      lastSyncedRange = nil
    }

    if previousEstimate != estimatedItemSize, let snapshot {
      lastSyncedRange = nil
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
      lastSyncedRange = nil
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
      lastSyncedRange = nil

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
      // Until every row in the new range is bound, a bounds change (the anchor or clamp scroll
      // below) must not run `syncVisibleCells()`: it would bind cells into `activeCells` that the
      // loop below then overwrites, leaving them mounted in `docView` but tracked nowhere.
      isSyncingVisibleCells = true
      activeCells.removeAll(keepingCapacity: true)

      // Rebuild Fenwick tree: O(1) and zero allocation when all rows share one uniform extent.
      fenwick = makeFenwick(for: target)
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
        if let newIndex = target.index(of: id, hintedAt: cell.boundIndex) {
          let newType = target.type(at: newIndex)
          if let range, range.contains(newIndex), cell.itemType == newType {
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

      var didChangeAnyExtent = false
      if let range {
        for index in range {
          let itemId = target.id(at: index)
          let itemType = target.type(at: index)
          let itemVersion = target.version(at: index)
          let itemWidth = target.width(at: index)
          let itemHeight = target.height(at: index)
          let cell: NativeListCell
          let isNewInSnapshot = animate && previousSnapshot?.index(of: itemId, hintedAt: index) == nil
          if let kept = keptCellByNewIndex[index] {
            cell = kept
            activeCells[index] = cell
            let needsRebind =
              crossAxisChanged
              || cell.boundVersion != itemVersion
              || cell.boundIndex != index
              || cell.boundCrossAxisSize != crossAxisSize
              || cell.boundExplicitWidth != itemWidth
              || cell.boundExplicitHeight != itemHeight
            if needsRebind {
              let delta = bind(cell, snapshot: target, index: index)
              if abs(delta) > 0.25 {
                didChangeAnyExtent = true
              }
            }
          } else {
            cell = dequeueCell(for: itemType)
            if cell.cellView.superview !== docView {
              docView.addSubview(cell.cellView)
            }
            activeCells[index] = cell
            let delta = bind(cell, snapshot: target, index: index)
            if abs(delta) > 0.25 {
              didChangeAnyExtent = true
            }
            if isNewInSnapshot {
              insertedCells.append(cell)
            }
          }
        }
      }
      isSyncingVisibleCells = false

      updateDocumentSize()

      // Re-align anchor once if binding updated any cell's measured height/width.
      var didClampScroll = false
      if anchorId != nil {
        scrollToAnchorOffsetOnly()
      } else {
        didClampScroll = clampScrollOriginIfNeeded()
      }
      if bindRowsUntilViewportFilled(snapshot: target) {
        didChangeAnyExtent = true
      }

      // Compute final frames and check whether any visible cell moved.
      for (index, cell) in activeCells {
        let itemId = target.id(at: index)
        let targetFrame = frameForItem(at: index, snapshot: target)
        if animate, let oldFrame = oldFramesById[itemId], oldFrame != targetFrame {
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
      if anchorId == nil && !didChangeAnyExtent && !didClampScroll {
        let finalRange = desiredCellRange()
        lastSyncedRange = (finalRange == range) ? finalRange : nil
      } else if anchorId != nil || didChangeAnyExtent {
        lastSyncedRange = nil
      }

      // Prune measured extents for deleted items when the map grows noticeably.
      if measuredExtents.count > max(256, target.count) {
        measuredExtents = measuredExtents.filter { target.index(of: $0.key) != nil }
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
      lastSyncedRange = nil
      CATransaction.begin()
      CATransaction.setDisableActions(true)
      isSyncingVisibleCells = true
      for (index, cell) in activeCells {
        guard index < snapshot.count else { continue }
        bind(cell, snapshot: snapshot, index: index)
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
          index < snapshot.count else { return }
    guard snapshot.explicitMainExtent(at: index, isHorizontal: isHorizontal) == nil else { return }
    let newExtent = max(0.0, Double(isHorizontal ? size.width : size.height))
    let oldExtent = fenwick.extent(at: index)
    guard abs(newExtent - oldExtent) > 0.25 else { return }

    measuredExtents[snapshot.id(at: index)] = MeasuredExtent(
      extent: newExtent,
      version: snapshot.version(at: index),
      crossAxisSize: crossAxisSize
    )
    fenwick.set(at: index, to: newExtent)
    lastSyncedRange = nil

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
    }
    guard !isSyncingVisibleCells else { return }
    if isProgrammaticScroll {
      didSyncDuringProgrammaticScroll = true
    }
    syncVisibleCells()
  }

  func scrollToOffsetProgrammatically(_ point: CGPoint) {
    anchorId = nil
    didSyncDuringProgrammaticScroll = false
    scrollProgrammatically(to: point)
    if !didSyncDuringProgrammaticScroll {
      syncVisibleCells()
    }
  }

  private func scrollProgrammatically(to point: CGPoint) {
    let clamped = clampedScrollOrigin(for: point)
    guard contentView.bounds.origin != clamped else { return }
    isProgrammaticScroll = true
    contentView.scroll(to: clamped)
    reflectScrolledClipView(contentView)
    isProgrammaticScroll = false
  }

  @discardableResult
  private func clampScrollOriginIfNeeded() -> Bool {
    let current = contentView.bounds.origin
    let clamped = clampedScrollOrigin(for: current)
    if abs(current.x - clamped.x) > 0.5 || abs(current.y - clamped.y) > 0.5 {
      scrollProgrammatically(to: clamped)
      return true
    }
    return false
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
    guard let snapshot, !snapshot.isEmpty else { return }
    guard bounds.width > 0 && bounds.height > 0 else { return }
    guard !isSyncingVisibleCells else { return }

    let initialRange = desiredCellRange()
    if initialRange == lastSyncedRange && activeCells.count == (initialRange?.count ?? 0) {
      lastSyncMainOffset = mainAxisOffset(of: contentView.bounds.origin) - leadingPadding
      return
    }

    isSyncingVisibleCells = true
    CATransaction.begin()
    CATransaction.setDisableActions(true)

    // 1-2. Recycle cells outside the desired range and bind the ones entering it. Rows that measure
    // shorter than their estimate leave the range short of the viewport's end, so repeat with the
    // range the measured extents give.
    var range = initialRange
    var extentChanged = false
    recycleCells(outside: range)
    for _ in 0 ..< Self.maxBindPasses {
      guard let current = range,
            bindMissingCells(in: current, snapshot: snapshot, keepingVisibleRowsInPlace: anchorId == nil) else {
        break
      }
      extentChanged = true
      range = desiredCellRange()
      recycleCells(outside: range)
    }

    // 3. Position all active cells accurately in O(visible).
    if let range {
      var cursor = leadingPadding + fenwick.prefixSum(before: range.lowerBound)
      for index in range {
        let extent = fenwick.extent(at: index)
        if let cell = activeCells[index] {
          let frame = makeCellFrame(mainOrigin: cursor, mainExtent: extent, snapshot: snapshot, index: index)
          if cell.cellView.frame != frame {
            cell.cellView.frame = frame
          }
        }
        cursor += extent
      }
    }

    CATransaction.commit()
    lastSyncedRange = extentChanged ? nil : range
    lastSyncMainOffset = mainAxisOffset(of: contentView.bounds.origin) - leadingPadding
    isSyncingVisibleCells = false
  }

  private func recycleCells(outside range: ClosedRange<Int>?) {
    guard let range else {
      for cell in activeCells.values {
        recycleCell(cell)
      }
      activeCells.removeAll(keepingCapacity: true)
      return
    }
    for index in activeCells.keys where !range.contains(index) {
      if let cell = activeCells.removeValue(forKey: index) {
        recycleCell(cell)
      }
    }
  }

  /// Binds a cell for every row in `range` that has none, and returns whether any of them measured
  /// a different extent than the list had for it. With `keepingVisibleRowsInPlace`, rows that
  /// change size above the viewport shift the scroll offset by the same amount, so the visible rows
  /// don't move.
  private func bindMissingCells(
    in range: ClosedRange<Int>,
    snapshot: NativeListSnapshot,
    keepingVisibleRowsInPlace: Bool
  ) -> Bool {
    let visibleStart = mainAxisOffset(of: contentView.bounds.origin)
    var extentChanged = false
    var aboveViewportDelta: Double = 0
    for index in range where activeCells[index] == nil {
      let itemEndBefore = leadingPadding + fenwick.prefixSum(before: index) + fenwick.extent(at: index)
      let cell = dequeueCell(for: snapshot.type(at: index))
      if cell.cellView.superview !== docView {
        docView.addSubview(cell.cellView)
      }
      activeCells[index] = cell
      let delta = bind(cell, snapshot: snapshot, index: index)
      guard abs(delta) > 0.25 else { continue }
      extentChanged = true
      if keepingVisibleRowsInPlace && visibleStart > 1.0 && itemEndBefore <= visibleStart {
        aboveViewportDelta += delta
      }
    }
    guard extentChanged else { return false }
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
    return true
  }

  /// Binds rows, without animation, until they cover the viewport, keeping an anchored row in
  /// place. Returns whether any row measured a different extent than its estimate.
  private func bindRowsUntilViewportFilled(snapshot: NativeListSnapshot) -> Bool {
    guard !snapshot.isEmpty else { return false }
    isSyncingVisibleCells = true
    defer { isSyncingVisibleCells = false }
    var extentChanged = false
    for _ in 0 ..< Self.maxBindPasses {
      guard let range = desiredCellRange(),
            bindMissingCells(in: range, snapshot: snapshot, keepingVisibleRowsInPlace: false) else {
        break
      }
      extentChanged = true
      if anchorId != nil {
        scrollToAnchorOffsetOnly()
      }
    }
    if extentChanged {
      lastSyncedRange = nil
    }
    return extentChanged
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
          let index = snapshot.index(of: anchorId) else {
      return false
    }
    let itemOrigin = leadingPadding + fenwick.prefixSum(before: index)
    let itemExtent = fenwick.extent(at: index)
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
  private func bind(_ cell: NativeListCell, snapshot: NativeListSnapshot, index: Int) -> Double {
    bindingCell = cell
    defer { bindingCell = nil }

    let itemId = snapshot.id(at: index)
    let itemVersion = snapshot.version(at: index)
    let explicitWidth = snapshot.width(at: index)
    let explicitHeight = snapshot.height(at: index)
    var width = explicitWidth
    var height = explicitHeight
    if isHorizontal {
      height = height ?? Double(crossAxisSize)
    } else {
      width = width ?? Double(crossAxisSize)
    }

    cell.itemId = itemId
    cell.boundIndex = index
    cell.boundVersion = itemVersion
    cell.boundCrossAxisSize = crossAxisSize
    cell.boundExplicitWidth = explicitWidth
    cell.boundExplicitHeight = explicitHeight
    cell.scrollView = self
    cell.setLayoutConstraints(width: width, height: height)

    if let cellRenderer {
      let arguments: (Double, any HybridViewSpec, String, Double) = (
        cell.cellId,
        cell.container,
        itemId,
        Double(index)
      )
      do {
        try cellRenderer.callSync(arguments)
      } catch {
        UIErrorHandler.report(error)
      }
    }

    let previousExtent = fenwick.extent(at: index)
    let nextExtent: Double
    if let explicit = isHorizontal ? explicitWidth : explicitHeight {
      nextExtent = explicit
    } else {
      let measuredSize = cell.contentHost.frame.size
      let measured = Double(isHorizontal ? measuredSize.width : measuredSize.height)
      if measured > 0 {
        nextExtent = measured
        measuredExtents[itemId] = MeasuredExtent(
          extent: measured,
          version: itemVersion,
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

  private func makeFenwick(for snapshot: NativeListSnapshot) -> NativeListFenwickTree {
    let count = snapshot.count
    guard count > 0 else { return NativeListFenwickTree() }
    let uniform = snapshot.uniformMainExtent(isHorizontal: isHorizontal)
    if uniform.isUniform {
      if let explicit = uniform.value {
        return NativeListFenwickTree(count: count, uniformExtent: explicit)
      }
      if measuredExtents.isEmpty {
        return NativeListFenwickTree(count: count, uniformExtent: estimatedItemSize)
      }
    }
    var extents = [Double](repeating: estimatedItemSize, count: count)
    let hasMeasured = !measuredExtents.isEmpty
    for i in 0 ..< count {
      if let explicit = snapshot.explicitMainExtent(at: i, isHorizontal: isHorizontal) {
        extents[i] = explicit
      } else if hasMeasured, let cached = measuredExtents[snapshot.id(at: i)] {
        extents[i] = cached.extent
      }
    }
    return NativeListFenwickTree(values: extents)
  }

  private func rebuildFenwickForUnmeasured(snapshot: NativeListSnapshot) {
    fenwick = makeFenwick(for: snapshot)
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

  private func frameForItem(at index: Int, snapshot: NativeListSnapshot) -> NSRect {
    let origin = leadingPadding + fenwick.prefixSum(before: index)
    let extent = fenwick.extent(at: index)
    return makeCellFrame(mainOrigin: origin, mainExtent: extent, snapshot: snapshot, index: index)
  }

  private func makeCellFrame(mainOrigin: Double, mainExtent: Double, snapshot: NativeListSnapshot, index: Int) -> NSRect {
    if isHorizontal {
      let height = CGFloat(snapshot.height(at: index) ?? Double(crossAxisSize))
      return NSRect(
        x: CGFloat(mainOrigin),
        y: contentPadding.top,
        width: CGFloat(mainExtent),
        height: height
      )
    } else {
      let width = CGFloat(snapshot.width(at: index) ?? Double(crossAxisSize))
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
      totalItemCount: snapshot?.count ?? 0,
      activeCellCount: activeCells.count,
      pooledCellCount: pooled,
      outgoingCellCount: outgoingCells.count,
      mountedCellViewCount: docView.subviews.count,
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
