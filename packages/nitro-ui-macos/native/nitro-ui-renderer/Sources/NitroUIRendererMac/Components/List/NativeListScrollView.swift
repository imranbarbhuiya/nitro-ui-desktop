internal import AppKit
internal import Foundation
internal import NitroModules
internal import QuartzCore

final class NativeListScrollView: NitroScrollViewBase {
  private let docView = FlippedView(frame: .zero)
  private(set) var isHorizontal = false
  private(set) var crossAxisSize: CGFloat = 0
  private var estimatedItemSize: Double = 44.0
  private var contentPadding = NSEdgeInsets(top: 0, left: 0, bottom: 0, right: 0)
  private var anchorId: String?
  private var anchorAlignment: CGFloat = 0

  private var snapshot: NativeListSnapshot?
  private var fenwick = NativeListFenwickTree()
  /// Measured main-axis extents by item id, reused when a snapshot brings the row back.
  private var measuredExtents: [String: Double] = [:]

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
  /// Whether the list is binding, recycling, or positioning rows, when bounds changes must not
  /// start another sync.
  private(set) var isSyncingVisibleCells = false
  private var isProgrammaticScroll = false
  private var didSyncDuringProgrammaticScroll = false
  private var hasScheduledSizeReposition = false
  private var lastSyncMainOffset: Double = 0
  private var lastSyncedRange: ClosedRange<Int>?
  /// How many rows of `lastSyncedRange` get a cell: all but the collapsed ones.
  private var lastSyncedBindableRowCount = 0

  /// Whether a sync is running with a budget of row renders.
  private var isBindBudgetActive = false
  /// The row renders the sync that is running started with.
  private var rowBindBudget = 0
  private var remainingRowBinds = 0
  private var didExhaustBindBudget = false
  private var deferredSyncTimer: Timer?
  private var rowsBoundCount = 0
  private var mostRowsBoundInOneSync = 0
  private var deferredSyncCount = 0
  private var fullSyncCount = 0
  private var postponedRepositionCount = 0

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
  private static let pullToRefreshThreshold: CGFloat = 120
  /// Most bind passes per sync. Each pass binds the rows the previous pass's measurements brought
  /// into the viewport, and stops once none are missing. After a jump, rows at the top of the
  /// viewport that measure shorter pull later rows up, so a pass can add as little as one row.
  private static let maxBindPasses = 48
  /// Most rows one sync renders: one snapshot apply, or one pass after a scroll or a layout change.
  /// Each render is a synchronous React render on the main thread, so a sync that needs more
  /// (thousands of rows thinner than a point in view) leaves the rest to the next turn of the
  /// main run loop.
  private static let maxRowBindsPerSync = 256

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    contentView.postsBoundsChangedNotifications = true
    documentView = docView

    boundsObserver = NotificationCenter.default.addObserver(
      forName: NSView.boundsDidChangeNotification,
      object: contentView,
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
    deferredSyncTimer?.invalidate()
    disposeAllCells()
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func canScroll(vertical: Bool, towardStart: Bool) -> Bool {
    guard vertical != isHorizontal else { return false }
    if super.canScroll(vertical: vertical, towardStart: towardStart) {
      return true
    }
    // A refreshable list that fits its viewport still takes a pull down from the top.
    return vertical && isRefreshControlEnabled && towardStart && contentView.bounds.origin.y <= 0.5
  }

  override func willScroll(with event: NSEvent) {
    if isRefreshControlEnabled && !isHorizontal {
      handlePullToRefreshScrollEvent(event, deltaY: event.scrollingDeltaY)
    }
    // Resting fingers on the trackpad sends events without movement, which leave the anchor alone.
    if event.scrollingDeltaX != 0 || event.scrollingDeltaY != 0 {
      anchorId = nil
    }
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
    cancelDeferredSync()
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
      fenwick = makeFenwick(for: snapshot)
      updateDocumentSize()
    }

    return crossAxisChanged || paddingChanged
  }

  func apply(_ update: NativeListUpdate, crossAxisChanged: Bool) {
    applyGeneration += 1
    let generation = applyGeneration
    cancelOutgoingAnimations()

    switch update {
    case .clear:
      cancelDeferredSync()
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
      let isOutermostSync = beginBindBudget()
      defer { endBindBudget(isOutermostSync) }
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
      // Until the rows are bound and positioned, a bounds change (the anchor or clamp scrolls
      // below) must not run `syncVisibleCells()`. Before the bind loop it would bind cells into
      // `activeCells` that the loop then overwrites, leaving them mounted in `docView` but tracked
      // nowhere; after it, it could recycle an inserted cell and rebind it to another row that
      // would then fade in.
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
          if target.collapsed(at: newIndex, isHorizontal: isHorizontal) {
            // The row has nothing to show any more, so its cell goes the way a deleted row's does.
            if animate {
              animatingOutgoing.append(cell)
            } else {
              recycleCell(cell)
            }
          } else if let range, range.contains(newIndex), cell.itemType == newType {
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

      /// Whether the row comes into view with this snapshot: it was not in the previous one, or
      /// was collapsed there and so had no cell.
      func appearsWithSnapshot(_ itemId: String, at index: Int) -> Bool {
        guard let previousSnapshot,
              let previousIndex = previousSnapshot.index(of: itemId, hintedAt: index) else {
          return true
        }
        return previousSnapshot.collapsed(at: previousIndex, isHorizontal: isHorizontal)
      }

      var didChangeAnyExtent = false
      if let range {
        for index in bindOrder(for: range, snapshot: target, countingRowsWithCells: true) {
          if target.collapsed(at: index, isHorizontal: isHorizontal) {
            continue
          }
          let itemId = target.id(at: index)
          let itemType = target.type(at: index)
          let itemVersion = target.version(at: index)
          let itemWidth = target.width(at: index)
          let itemHeight = target.height(at: index)
          let isNewInSnapshot = animate && appearsWithSnapshot(itemId, at: index)
          if let kept = keptCellByNewIndex[index] {
            let needsRebind =
              crossAxisChanged
              || kept.boundVersion != itemVersion
              || kept.boundIndex != index
              || kept.boundCrossAxisSize != crossAxisSize
              || kept.boundExplicitWidth != itemWidth
              || kept.boundExplicitHeight != itemHeight
            guard needsRebind else {
              activeCells[index] = kept
              continue
            }
            guard reserveRowBind() else {
              // Bound on the next turn, into a cell from the pool.
              recycleCell(kept)
              continue
            }
            activeCells[index] = kept
            let delta = bind(kept, snapshot: target, index: index)
            if abs(delta) > 0.25 {
              didChangeAnyExtent = true
            }
          } else {
            guard reserveRowBind() else { continue }
            let cell = dequeueCell(for: itemType)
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
      // The anchor and clamp scrolls may have moved the range off some of the rows bound above.
      recycleCells(outside: desiredCellRange())
      insertedCells.removeAll { cell in cell.boundIndex.map { activeCells[$0] !== cell } ?? true }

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
      isSyncingVisibleCells = false

      CATransaction.commit()
      if anchorId == nil && !didChangeAnyExtent && !didClampScroll && !didExhaustBindBudget {
        let finalRange = desiredCellRange()
        lastSyncedRange = (finalRange == range) ? finalRange : nil
        lastSyncedBindableRowCount = bindableRowCount(in: lastSyncedRange, snapshot: target)
      } else if anchorId != nil || didChangeAnyExtent || didExhaustBindBudget {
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
    let isOutermostSync = beginBindBudget()
    defer { endBindBudget(isOutermostSync) }
    if crossAxisChanged {
      lastSyncedRange = nil
      CATransaction.begin()
      CATransaction.setDisableActions(true)
      isSyncingVisibleCells = true
      if activeCells.count <= remainingRowBinds {
        for (index, cell) in activeCells {
          guard index < snapshot.count, reserveRowBind() else { continue }
          bind(cell, snapshot: snapshot, index: index)
        }
      } else {
        // More rows than one sync renders: the rows in view first. The others give their cells
        // back and bind again on the next turns.
        let visible = visibleViewportRange()
        let indices = activeCells.keys.sorted { first, second in
          let isFirstVisible = visible?.contains(first) ?? false
          let isSecondVisible = visible?.contains(second) ?? false
          return isFirstVisible == isSecondVisible ? first < second : isFirstVisible
        }
        for index in indices {
          guard index < snapshot.count, let cell = activeCells[index] else { continue }
          if reserveRowBind() {
            bind(cell, snapshot: snapshot, index: index)
          } else {
            activeCells.removeValue(forKey: index)
            recycleCell(cell)
          }
        }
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

    measuredExtents[snapshot.id(at: index)] = newExtent
    fenwick.set(at: index, to: newExtent)
    lastSyncedRange = nil

    guard !hasScheduledSizeReposition else { return }
    hasScheduledSizeReposition = true
    let reposition = { [weak self] in
      guard let self else { return }
      self.hasScheduledSizeReposition = false
      self.updateDocumentSize()
      // One budget of row renders for both steps.
      let isOutermostSync = self.beginBindBudget()
      defer { self.endBindBudget(isOutermostSync) }
      self.alignToAnchorIfNeeded(allowFollowUp: false)
      // An anchored list syncs above only if it had to scroll. The rows after the resized one move either way.
      self.syncVisibleCells()
    }
    if LayoutRequests.shared.isRunning {
      // A native view resized the cell outside a React update. The rows have to move in the display pass that draws
      // the cell's new content, so they move as soon as the pass has laid its trees out.
      //
      // That is not always a display pass. AppKit also lays a window out while it presents a sheet, which can be in
      // the middle of a React commit, and React can't render a row there. So the rows that have a cell move now and
      // none is rendered: a budget of no row renders leaves the rows that come into view to the next turn of the
      // run loop. The overscan covers that turn.
      LayoutRequests.shared.afterPass { [weak self] in
        guard let self else { return }
        // A row that the list is rendering can open a sheet from its own mount, and this is then inside the list's
        // sync. That sync ignores a nested one and has already picked its rows, so the rows move once it has ended.
        //
        // The list also scrolls between the syncs of one budget, to its anchor or back inside its content, and the
        // app's scroll handler can open a sheet there. The budget below would not replace the one that is open, and
        // rows would be rendered inside the handler's React update.
        if self.isSyncingVisibleCells || self.isBindBudgetActive {
          self.postponedRepositionCount += 1
          DispatchQueue.main.async(execute: reposition)
          return
        }
        let isOutermostSync = self.beginBindBudget(rows: 0)
        defer { self.endBindBudget(isOutermostSync) }
        reposition()
      }
    } else {
      // The rows move after the React update that resized the cell.
      DispatchQueue.main.async(execute: reposition)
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
    let syncedCellCount = initialRange == nil ? 0 : lastSyncedBindableRowCount
    if initialRange == lastSyncedRange && activeCells.count == syncedCellCount {
      lastSyncMainOffset = mainAxisOffset(of: contentView.bounds.origin) - leadingPadding
      return
    }

    let isOutermostSync = beginBindBudget()
    defer { endBindBudget(isOutermostSync) }
    fullSyncCount += 1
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
        // A collapsed row has no cell and no extent.
        if snapshot.collapsed(at: index, isHorizontal: isHorizontal) {
          continue
        }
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
    lastSyncedRange = (extentChanged || didExhaustBindBudget) ? nil : range
    lastSyncedBindableRowCount = bindableRowCount(in: lastSyncedRange, snapshot: snapshot)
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

  /// Binds a cell for every row in `range` that has none and is not collapsed, while the sync's
  /// budget lasts, and returns whether any of them measured a different extent than the list had
  /// for it. With `keepingVisibleRowsInPlace`, rows that change size above the viewport shift the
  /// scroll offset by the same amount, so the visible rows don't move.
  private func bindMissingCells(
    in range: ClosedRange<Int>,
    snapshot: NativeListSnapshot,
    keepingVisibleRowsInPlace: Bool
  ) -> Bool {
    let visibleStart = mainAxisOffset(of: contentView.bounds.origin)
    var extentChanged = false
    var aboveViewportDelta: Double = 0
    for index in bindOrder(for: range, snapshot: snapshot, countingRowsWithCells: false) {
      if snapshot.collapsed(at: index, isHorizontal: isHorizontal) || activeCells[index] != nil {
        continue
      }
      // The rest bind on the next turn.
      guard reserveRowBind() else { break }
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
    let wasSyncingVisibleCells = isSyncingVisibleCells
    isSyncingVisibleCells = true
    defer { isSyncingVisibleCells = wasSyncingVisibleCells }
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
    let isOutermostSync = beginBindBudget()
    defer { endBindBudget(isOutermostSync) }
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
      // Horizontal rows lay out left to right in every layout direction.
      desired = CGFloat(itemOrigin) - contentPadding.left - shift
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

  // MARK: - Row Render Budget

  /// Gives a sync its budget of row renders, unless the sync it runs inside already has one.
  /// Returns whether it did; pass that to `endBindBudget` when the sync ends. With a budget of
  /// `rows: 0` the sync moves and recycles cells and leaves every row render to the next turn.
  private func beginBindBudget(rows: Int = NativeListScrollView.maxRowBindsPerSync) -> Bool {
    guard !isBindBudgetActive else { return false }
    isBindBudgetActive = true
    rowBindBudget = rows
    remainingRowBinds = rows
    didExhaustBindBudget = false
    return true
  }

  private func endBindBudget(_ isOutermostSync: Bool) {
    guard isOutermostSync else { return }
    isBindBudgetActive = false
    mostRowsBoundInOneSync = max(mostRowsBoundInOneSync, rowBindBudget - remainingRowBinds)
    if didExhaustBindBudget {
      scheduleDeferredSync()
    }
  }

  /// Takes one row render from the sync's budget. Once none is left the sync stops binding rows,
  /// and another sync binds them on the next turn of the run loop.
  private func reserveRowBind() -> Bool {
    guard remainingRowBinds > 0 else {
      didExhaustBindBudget = true
      return false
    }
    remainingRowBinds -= 1
    return true
  }

  /// Syncs again on the next turn of the main run loop, for the rows the last sync's budget left
  /// out. That sync reads the snapshot, scroll offset and anchor of its own turn, so it binds what
  /// the list shows by then: other rows once the list has scrolled or has a new snapshot. Clearing
  /// the data source or removing the list cancels it.
  ///
  /// A run loop timer rather than a block on the main queue: it can be cancelled, and the run
  /// loop runs other timers between two syncs. Events queued for the app were handled between
  /// syncs in most runs of the example's self-test, and never later than with main-queue blocks.
  private func scheduleDeferredSync() {
    guard deferredSyncTimer == nil else { return }
    deferredSyncCount += 1
    let timer = Timer(timeInterval: 0, repeats: false) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self else { return }
        self.deferredSyncTimer = nil
        self.runDeferredSync()
      }
    }
    deferredSyncTimer = timer
    RunLoop.main.add(timer, forMode: .common)
  }

  private func cancelDeferredSync() {
    guard let timer = deferredSyncTimer else { return }
    timer.invalidate()
    deferredSyncTimer = nil
    Self.cancelledDeferredSyncCount += 1
  }

  /// Deferred syncs cancelled before they ran, across every list, for diagnostics.
  static var cancelledDeferredSyncCount = 0

  private func runDeferredSync() {
    guard snapshot != nil, cellRenderer != nil else { return }
    // A sync that is running schedules another one itself if it leaves rows out.
    guard !isSyncingVisibleCells && !isBindingRow else { return }
    let isOutermostSync = beginBindBudget()
    defer { endBindBudget(isOutermostSync) }
    if anchorId != nil {
      scrollToAnchorOffsetOnly()
    }
    syncVisibleCells()
    alignToAnchorIfNeeded(allowFollowUp: false)
  }

  /// The rows of `range` in the order a sync binds them. All of it in index order while the budget
  /// covers every row to bind. Otherwise the rows the budget should go to come first: the rows
  /// around the anchored row when there is one, and the rows in view when there is none.
  /// `countingRowsWithCells` counts every row that is not collapsed as one to bind, for a snapshot
  /// whose rows may all need a new render.
  private func bindOrder(
    for range: ClosedRange<Int>,
    snapshot: NativeListSnapshot,
    countingRowsWithCells: Bool
  ) -> NativeListBindOrder {
    if range.count <= remainingRowBinds {
      return NativeListBindOrder(parts: [range])
    }
    var rowsToBind = 0
    for index in range where !snapshot.collapsed(at: index, isHorizontal: isHorizontal) {
      if countingRowsWithCells || activeCells[index] == nil {
        rowsToBind += 1
        if rowsToBind > remainingRowBinds {
          break
        }
      }
    }
    guard rowsToBind > remainingRowBinds else {
      return NativeListBindOrder(parts: [range])
    }
    // The range comes from estimates until the rows are measured, and rows that measure taller
    // push the far end of it out of view. The anchored row stays where it is, so its neighbours
    // are the ones in view afterwards.
    if let anchorId, let anchorIndex = snapshot.index(of: anchorId) {
      return NativeListBindOrder(range: range, around: anchorIndex, shareBefore: Double(anchorAlignment))
    }
    guard let visible = visibleViewportRange() else {
      return NativeListBindOrder(parts: [range])
    }
    let lower = max(range.lowerBound, visible.lowerBound)
    let upper = min(range.upperBound, visible.upperBound)
    guard lower <= upper else { return NativeListBindOrder(parts: [range]) }
    var parts = [lower ... upper]
    if range.lowerBound < lower {
      parts.append(range.lowerBound ... lower - 1)
    }
    if upper < range.upperBound {
      parts.append(upper + 1 ... range.upperBound)
    }
    return NativeListBindOrder(parts: parts)
  }

  /// How many rows of `range` get a cell.
  private func bindableRowCount(in range: ClosedRange<Int>?, snapshot: NativeListSnapshot) -> Int {
    guard let range else { return 0 }
    guard snapshot.hasCollapsedRows(isHorizontal: isHorizontal) else { return range.count }
    var count = 0
    for index in range where !snapshot.collapsed(at: index, isHorizontal: isHorizontal) {
      count += 1
    }
    return count
  }

  // MARK: - Cell Binding & Recycling

  @discardableResult
  private func bind(_ cell: NativeListCell, snapshot: NativeListSnapshot, index: Int) -> Double {
    bindingCell = cell
    defer { bindingCell = nil }
    rowsBoundCount += 1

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
    cell.cellView.listScrollView = self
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
        measuredExtents[itemId] = measured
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
        extents[i] = cached
      }
    }
    return NativeListFenwickTree(values: extents)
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

  // MARK: - Accessibility & Diagnostics

  var itemCount: Int { snapshot?.count ?? 0 }

  /// The rows accessibility counts: every row of the data source that is not collapsed.
  var accessibilityRowCount: Int {
    guard let snapshot else { return 0 }
    return snapshot.shownRowCount(before: snapshot.count, isHorizontal: isHorizontal)
  }

  /// The row's position among the rows that are not collapsed.
  func accessibilityRowIndex(ofRow index: Int) -> Int {
    snapshot?.shownRowCount(before: index, isHorizontal: isHorizontal) ?? index
  }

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
        if let snapshot, index < snapshot.count, snapshot.collapsed(at: index, isHorizontal: isHorizontal) {
          // Nothing to show.
          continue
        }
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
      totalItemCount: itemCount,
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
      blankVisibleRowCount: blankCount,
      rowsBoundCount: rowsBoundCount,
      mostRowsBoundInOneSync: mostRowsBoundInOneSync,
      deferredSyncCount: deferredSyncCount,
      fullSyncCount: fullSyncCount,
      postponedRepositionCount: postponedRepositionCount
    )
  }
}

/// Row indices in the order a sync binds them: ranges one after the other, or the rows of one
/// range by how close they are to an anchored row.
struct NativeListBindOrder: Sequence, IteratorProtocol {
  private var parts: ArraySlice<ClosedRange<Int>>
  private var nextInPart = 0
  private var lastInPart = -1

  /// Around an anchored row: the next row at or after it, and the next row before it.
  private var isAroundAnchor = false
  private var nextAfter = 0
  private var lastAfter = -1
  private var nextBefore = -1
  private var firstBefore = 0
  private var takenAfter = 0
  private var takenBefore = 0
  private var shareBefore = 0.0

  init(parts: [ClosedRange<Int>]) {
    self.parts = parts[...]
  }

  /// The rows of `range` outwards from `anchor`. `shareBefore` is the part of the viewport before
  /// the anchored row, its alignment: 1 takes every row before it first, 0 every row after it,
  /// and 0.5 takes them in turns.
  init(range: ClosedRange<Int>, around anchor: Int, shareBefore: Double) {
    parts = []
    isAroundAnchor = true
    let pivot = Swift.min(Swift.max(anchor, range.lowerBound), range.upperBound + 1)
    nextAfter = pivot
    lastAfter = range.upperBound
    nextBefore = pivot - 1
    firstBefore = range.lowerBound
    self.shareBefore = Swift.min(1, Swift.max(0, shareBefore))
  }

  mutating func next() -> Int? {
    guard isAroundAnchor else {
      while nextInPart > lastInPart {
        guard let part = parts.popFirst() else { return nil }
        nextInPart = part.lowerBound
        lastInPart = part.upperBound
      }
      defer { nextInPart += 1 }
      return nextInPart
    }
    let hasAfter = nextAfter <= lastAfter
    let hasBefore = nextBefore >= firstBefore
    guard hasAfter || hasBefore else { return nil }
    let takesBefore = hasBefore
      && (!hasAfter || Double(takenBefore) * (1 - shareBefore) < Double(takenAfter) * shareBefore)
    if takesBefore {
      takenBefore += 1
      defer { nextBefore -= 1 }
      return nextBefore
    }
    takenAfter += 1
    defer { nextAfter += 1 }
    return nextAfter
  }
}
