internal import AppKit
internal import Foundation
internal import NitroModules
internal import QuartzCore

final class FlippedClipView: NSClipView {
  override var isFlipped: Bool { true }
}

private struct WeakDeferredLabel {
  weak var label: LabelView?
}

private struct WeakNitroScrollView {
  let id: ObjectIdentifier
  weak var scrollView: NitroScrollView?
}

final class NitroScrollView: NSScrollView, InteractionControllableView, TransformableView {
  // Accessed on the main thread by AppKit views inside NitroUIRendererMac.
  nonisolated(unsafe) private static var unscheduledDeferredScrollViewCount: Int = 0
  nonisolated(unsafe) private static var activeDeferredScrollViews: [WeakNitroScrollView] = []

  @inline(__always)
  static var hasUnscheduledDeferredScrollViews: Bool {
    unscheduledDeferredScrollViewCount > 0
  }

  /// Schedules a coalesced deferred-label flush on any enclosing `NitroScrollView` that currently
  /// holds unscheduled deferred labels. Returns immediately when no scroll view needs flushing.
  static func scheduleCoalescedFlush(for view: NSView?) {
    guard unscheduledDeferredScrollViewCount > 0 else { return }
    var cursor = view
    while let node = cursor {
      if let scrollView = node as? NitroScrollView,
         !scrollView.deferredLabels.isEmpty,
         !scrollView.isFlushScheduled {
        scrollView.scheduleDeferredFlush()
        if unscheduledDeferredScrollViewCount == 0 {
          return
        }
      }
      cursor = node.superview
    }
  }

  /// Schedules a coalesced flush on all `NitroScrollView` instances with deferred labels
  /// (used on superview changes so labels reparented out of a scroll view in the same window
  /// unregister and redraw promptly).
  static func scheduleCoalescedFlushForAll() {
    guard unscheduledDeferredScrollViewCount > 0 else { return }
    let snapshot = activeDeferredScrollViews
    for entry in snapshot {
      if let scrollView = entry.scrollView,
         !scrollView.deferredLabels.isEmpty,
         !scrollView.isFlushScheduled {
        scrollView.scheduleDeferredFlush()
      }
    }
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
  private var deferredLabels: [WeakDeferredLabel] = []
  private var deferredBoundsObserver: NSObjectProtocol?
  private var previousPostsBoundsChanged: Bool?
  private var isCountedActive = false
  private var isCountedUnscheduled = false
  private var isFlushScheduled = false
  private var hasPendingRunLoopFlush = false
  private var gestureRouter = NitroScrollGestureRouter()
  var contentInsetAdjustmentBehavior: ContentInsetAdjustmentBehavior = .automatic {
    didSet {
      updateAdjustedContentInsets()
    }
  }

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    let clipView = FlippedClipView(frame: NSRect(origin: .zero, size: frameRect.size))
    clipView.drawsBackground = false
    contentView = clipView

    drawsBackground = false
    borderType = .noBorder
    wantsLayer = true
    scrollerStyle = .overlay
    autohidesScrollers = true
    hasVerticalScroller = true
    hasHorizontalScroller = true
    automaticallyAdjustsContentInsets = false
    usesPredominantAxisScrolling = true
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  deinit {
    if let deferredBoundsObserver {
      NotificationCenter.default.removeObserver(deferredBoundsObserver)
    }
    deferredLabels.removeAll()
    syncGlobalDeferredState(isDeinit: true)
  }

  private func syncGlobalDeferredState(isDeinit: Bool = false) {
    let wantActive = !isDeinit && !deferredLabels.isEmpty
    let wantUnscheduled = wantActive && !isFlushScheduled
    if wantUnscheduled != isCountedUnscheduled {
      isCountedUnscheduled = wantUnscheduled
      Self.unscheduledDeferredScrollViewCount += wantUnscheduled ? 1 : -1
    }
    if wantActive != isCountedActive {
      isCountedActive = wantActive
      let myId = ObjectIdentifier(self)
      if wantActive {
        Self.activeDeferredScrollViews.append(WeakNitroScrollView(id: myId, scrollView: self))
      } else {
        Self.activeDeferredScrollViews.removeAll { $0.id == myId || $0.scrollView == nil }
      }
    }
  }

  private func cleanupObserverIfEmpty() {
    guard deferredLabels.isEmpty, let observer = deferredBoundsObserver else { return }
    NotificationCenter.default.removeObserver(observer)
    deferredBoundsObserver = nil
    if let previous = previousPostsBoundsChanged {
      contentView.postsBoundsChangedNotifications = previous
      previousPostsBoundsChanged = nil
    }
  }

  func registerDeferredLabel(_ label: LabelView) {
    if label.deferredScrollView === self {
      return
    }
    if let previous = label.deferredScrollView {
      previous.unregisterDeferredLabel(label)
    }
    label.deferredSlotIndex = deferredLabels.count
    label.deferredScrollView = self
    deferredLabels.append(WeakDeferredLabel(label: label))
    if deferredBoundsObserver == nil {
      previousPostsBoundsChanged = contentView.postsBoundsChangedNotifications
      contentView.postsBoundsChangedNotifications = true
      deferredBoundsObserver = NotificationCenter.default.addObserver(
        forName: NSView.boundsDidChangeNotification,
        object: contentView,
        queue: nil
      ) { [weak self] _ in
        self?.flushVisibleDeferredLabels()
      }
    }
    syncGlobalDeferredState()
  }

  func unregisterDeferredLabel(_ label: LabelView) {
    guard label.deferredScrollView === self else { return }
    let idx = label.deferredSlotIndex
    label.deferredScrollView = nil
    label.deferredSlotIndex = -1
    let lastIdx = deferredLabels.count - 1
    if idx >= 0 && idx <= lastIdx {
      if idx != lastIdx {
        let moved = deferredLabels[lastIdx]
        deferredLabels[idx] = moved
        if let movedLabel = moved.label, movedLabel.deferredScrollView === self {
          movedLabel.deferredSlotIndex = idx
        }
      }
      deferredLabels.removeLast()
    }
    if deferredLabels.isEmpty {
      isFlushScheduled = false
      cleanupObserverIfEmpty()
    }
    syncGlobalDeferredState()
  }

  private func clearDeferredLabelsOnWindowDetach() {
    guard !deferredLabels.isEmpty else { return }
    for entry in deferredLabels {
      if let label = entry.label, label.deferredScrollView === self {
        label.deferredScrollView = nil
        label.deferredSlotIndex = -1
      }
    }
    deferredLabels.removeAll(keepingCapacity: false)
    isFlushScheduled = false
    cleanupObserverIfEmpty()
    syncGlobalDeferredState()
  }

  func scheduleDeferredFlush() {
    guard !deferredLabels.isEmpty, !isFlushScheduled else { return }
    isFlushScheduled = true
    syncGlobalDeferredState()
    guard !hasPendingRunLoopFlush else { return }
    hasPendingRunLoopFlush = true
    RunLoop.main.perform(inModes: [.common]) { [weak self] in
      guard let self else { return }
      self.hasPendingRunLoopFlush = false
      guard self.isFlushScheduled else { return }
      self.isFlushScheduled = false
      self.flushVisibleDeferredLabels()
    }
  }

  private func flushVisibleDeferredLabels() {
    guard !deferredLabels.isEmpty else {
      isFlushScheduled = false
      cleanupObserverIfEmpty()
      syncGlobalDeferredState()
      return
    }
    var writeIdx = 0
    let initialCount = deferredLabels.count
    for readIdx in 0 ..< initialCount {
      let entry = deferredLabels[readIdx]
      guard let label = entry.label, label.deferredScrollView === self else {
        continue
      }
      guard label.window != nil else {
        label.deferredScrollView = nil
        label.deferredSlotIndex = -1
        continue
      }
      if label.isHiddenOrHasHiddenAncestor {
        // Hidden labels stay dirty (uploadedVersion != contentVersion) and re-evaluate in viewDidUnhide().
        label.deferredScrollView = nil
        label.deferredSlotIndex = -1
        continue
      }
      if !label.visibleRect.isEmpty {
        label.deferredScrollView = nil
        label.deferredSlotIndex = -1
        label.needsDisplay = true
        continue
      }
      let nextScrollView = label.findDeferringScrollView()
      if nextScrollView !== self {
        label.deferredScrollView = nil
        label.deferredSlotIndex = -1
        if let nextScrollView {
          nextScrollView.registerDeferredLabel(label)
        } else {
          label.needsDisplay = true
        }
        continue
      }
      label.deferredSlotIndex = writeIdx
      if writeIdx != readIdx {
        deferredLabels[writeIdx] = entry
      }
      writeIdx += 1
    }
    if writeIdx < initialCount {
      deferredLabels.removeLast(initialCount - writeIdx)
    }
    if deferredLabels.isEmpty {
      isFlushScheduled = false
      cleanupObserverIfEmpty()
    }
    syncGlobalDeferredState()
  }

  override var isFlipped: Bool { true }

  override func setFrameOrigin(_ newOrigin: NSPoint) {
    let changed = frame.origin != newOrigin
    super.setFrameOrigin(newOrigin)
    applyNitroTransform()
    if changed && Self.hasUnscheduledDeferredScrollViews {
      Self.scheduleCoalescedFlush(for: superview)
    }
  }

  override func setFrameSize(_ newSize: NSSize) {
    let changed = frame.size != newSize
    super.setFrameSize(newSize)
    applyNitroTransform()
    updateAdjustedContentInsets()
    if !deferredLabels.isEmpty {
      flushVisibleDeferredLabels()
    }
    if changed && Self.hasUnscheduledDeferredScrollViews {
      Self.scheduleCoalescedFlush(for: superview)
    }
  }

  override func layout() {
    super.layout()
    applyNitroTransform()
    updateAdjustedContentInsets()
    if !deferredLabels.isEmpty {
      flushVisibleDeferredLabels()
    }
  }

  override func viewDidMoveToSuperview() {
    super.viewDidMoveToSuperview()
    applyNitroTransform()
    if Self.hasUnscheduledDeferredScrollViews {
      Self.scheduleCoalescedFlushForAll()
    }
  }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    applyNitroTransform()
    if window == nil && !deferredLabels.isEmpty {
      clearDeferredLabelsOnWindowDetach()
    }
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
    if !nitroTransform.isIdentity && Self.hasUnscheduledDeferredScrollViews {
      Self.scheduleCoalescedFlush(for: superview)
    }
    if NitroAnimationContext.isAnimating, let session = NitroAnimationContext.activeSession {
      let fromValue = session.currentPresentedValue(
        for: layer,
        keyPath: "transform",
        fallback: { NSValue(caTransform3D: layer.transform) }
      )
      NitroAnimationContext.performApplyingModel {
        layer.transform = target
      }
      session.recordLayerChange(
        layer: layer,
        keyPath: "transform",
        fromValue: fromValue,
        readToValue: { [weak layer] in NSValue(caTransform3D: layer?.transform ?? target) },
        syncModel: { [weak self, weak layer] value in
          guard let self, let layer, let nsValue = value as? NSValue else { return }
          let matrix = nsValue.caTransform3DValue
          self.nitroTransform = NitroTransformState.from(
            caTransform3D: matrix,
            size: self.bounds.size,
            previous: self.nitroTransform
          )
          self.hasAppliedNonIdentityTransform = !CATransform3DIsIdentity(matrix)
          layer.transform = matrix
        }
      )
      return
    }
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
    let docSize = documentView?.frame.size ?? .zero
    let visibleSize = contentView.bounds.size
    let canScrollVertically = docSize.height > visibleSize.height + 0.5
    let canScrollHorizontally = docSize.width > visibleSize.width + 0.5

    if let routed = gestureRouter.route(
      event,
      canScrollVertically: canScrollVertically,
      canScrollHorizontally: canScrollHorizontally
    ) {
      for routedEvent in routed.events {
        switch routed.target {
        case .this: super.scrollWheel(with: routedEvent)
        case .enclosing: nextResponder?.scrollWheel(with: routedEvent)
        }
      }
      return
    }

    // A mouse wheel has no gestures, so each event picks its own scroll view.
    let deltaX = event.scrollingDeltaX
    let deltaY = event.scrollingDeltaY
    let verticalDominant = abs(deltaY) >= abs(deltaX)

    // Forward scroll events along non-scrollable axes to enclosing scroll views.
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
      let minY = -contentInsets.top
      let maxY = max(minY, docSize.height - visibleSize.height + contentInsets.bottom)
      if (deltaY > 0 && origin.y <= minY + 0.5) || (deltaY < 0 && origin.y >= maxY - 0.5) {
        nextResponder?.scrollWheel(with: event)
        return
      }
    } else {
      let minX = -contentInsets.left
      let maxX = max(minX, docSize.width - visibleSize.width + contentInsets.right)
      if (deltaX > 0 && origin.x <= minX + 0.5) || (deltaX < 0 && origin.x >= maxX - 0.5) {
        nextResponder?.scrollWheel(with: event)
        return
      }
    }

    super.scrollWheel(with: event)
  }

  func updateAdjustedContentInsets() {
    let docSize = documentView?.frame.size ?? .zero
    let visibleSize = bounds.size
    let safe = safeAreaInsets
    let next: NSEdgeInsets
    switch contentInsetAdjustmentBehavior {
    case .never:
      next = NSEdgeInsets()
    case .always:
      next = safe
    case .automatic, .scrollableaxes:
      let scrollableV = docSize.height > visibleSize.height + 0.5
      let scrollableH = docSize.width > visibleSize.width + 0.5
      next = NSEdgeInsets(
        top: scrollableV ? safe.top : 0,
        left: scrollableH ? safe.left : 0,
        bottom: scrollableV ? safe.bottom : 0,
        right: scrollableH ? safe.right : 0
      )
    }
    if contentInsets.top != next.top
      || contentInsets.left != next.left
      || contentInsets.bottom != next.bottom
      || contentInsets.right != next.right {
      contentInsets = next
      if !deferredLabels.isEmpty {
        scheduleDeferredFlush()
      }
    }
  }
}

final class HybridScrollView: HybridScrollViewSpec {
  typealias AllowedChildrenType = any ScrollViewContent

  let view = NitroScrollView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var showsVerticalScrollIndicator: Bool {
    get { view.hasVerticalScroller }
    set { view.hasVerticalScroller = newValue }
  }

  var showsHorizontalScrollIndicator: Bool {
    get { view.hasHorizontalScroller }
    set { view.hasHorizontalScroller = newValue }
  }

  var contentInsetAdjustmentBehavior: ContentInsetAdjustmentBehavior {
    get { view.contentInsetAdjustmentBehavior }
    set { view.contentInsetAdjustmentBehavior = newValue }
  }

  // Only Android uses this.
  var isNestedScrollingEnabled: Bool?

  func appendChild(child: any HybridViewSpec) throws {
    guard child is AllowedChildrenType else {
      throw RuntimeError("Unsupported child View type for HybridScrollView. Expected ScrollViewContent.")
    }
    view.documentView = child.view
    child.parentReference = self
    view.updateAdjustedContentInsets()
  }

  func insertBefore(child: any HybridViewSpec, beforeChild: any HybridViewSpec) throws {
    try appendChild(child: child)
  }

  func removeChild(child: any HybridViewSpec) throws {
    if view.documentView === child.view {
      view.documentView = nil
    }
    child.parentReference = nil
    view.updateAdjustedContentInsets()
  }
}
