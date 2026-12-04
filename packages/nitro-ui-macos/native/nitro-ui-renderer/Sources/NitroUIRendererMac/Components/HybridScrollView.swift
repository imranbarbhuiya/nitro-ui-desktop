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

final class NitroScrollView: NSScrollView, InteractionControllableView, TransformableView {
  var isUserInteractionEnabled: Bool = true
  var nitroTransform = NitroTransformState()
  private var hasAppliedNonIdentityTransform = false
  private var deferredLabels: [WeakDeferredLabel] = []
  private var deferredBoundsObserver: NSObjectProtocol?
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
  }

  func registerDeferredLabel(_ label: LabelView) {
    deferredLabels.append(WeakDeferredLabel(label: label))
    if deferredBoundsObserver == nil {
      contentView.postsBoundsChangedNotifications = true
      deferredBoundsObserver = NotificationCenter.default.addObserver(
        forName: NSView.boundsDidChangeNotification,
        object: contentView,
        queue: nil
      ) { [weak self] _ in
        self?.flushVisibleDeferredLabels()
      }
    }
  }

  private func flushVisibleDeferredLabels() {
    guard !deferredLabels.isEmpty else { return }
    var remaining: [WeakDeferredLabel] = []
    remaining.reserveCapacity(deferredLabels.count)
    for entry in deferredLabels {
      guard let label = entry.label, label.isDeferredInScrollView, label.window != nil else {
        continue
      }
      if !label.visibleRect.isEmpty {
        label.isDeferredInScrollView = false
        label.needsDisplay = true
      } else {
        remaining.append(entry)
      }
    }
    deferredLabels = remaining
    if deferredLabels.isEmpty, let observer = deferredBoundsObserver {
      NotificationCenter.default.removeObserver(observer)
      deferredBoundsObserver = nil
      contentView.postsBoundsChangedNotifications = false
    }
  }

  override var isFlipped: Bool { true }

  override func setFrameOrigin(_ newOrigin: NSPoint) {
    super.setFrameOrigin(newOrigin)
    applyNitroTransform()
  }

  override func setFrameSize(_ newSize: NSSize) {
    super.setFrameSize(newSize)
    applyNitroTransform()
    updateAdjustedContentInsets()
    if !deferredLabels.isEmpty {
      flushVisibleDeferredLabels()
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

    // For non-trackpad discrete wheel events at a scroll boundary, chain to an outer scroll view.
    if event.phase.isEmpty && event.momentumPhase.isEmpty {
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
