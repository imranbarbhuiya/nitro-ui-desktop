internal import AppKit
internal import NitroModules

final class FlippedClipView: NSClipView {
  override var isFlipped: Bool { true }

  /// Starts the scrollable area at zero on an axis where the document is laid out with an offset and
  /// ends it at the document's far edge, like the content size iOS gives a scroll view. Space before
  /// content with a margin stays reachable, and content pulled before zero by a negative margin is cut
  /// off. AppKit would span the document's own frame. Like AppKit, the area is at least as large as
  /// the clip view inside the content insets.
  override var documentRect: NSRect {
    let rect = super.documentRect
    guard let frame = documentView?.frame, frame.minX != 0 || frame.minY != 0 else { return rect }
    let insets = (superview as? NSScrollView)?.contentInsets ?? NSEdgeInsets()
    var result = rect
    if frame.minX != 0 {
      result.origin.x = 0
      result.size.width = max(frame.maxX, bounds.width - insets.left - insets.right, 0)
    }
    if frame.minY != 0 {
      result.origin.y = 0
      result.size.height = max(frame.maxY, bounds.height - insets.top - insets.bottom, 0)
    }
    return result
  }
}

/// What `ScrollView` and `List` share: a flipped clip view, overlay scrollers, transform-aware hit
/// testing, and scroll-wheel routing between nested scroll views.
class NitroScrollViewBase: NSScrollView, InteractionControllableView {
  var isUserInteractionEnabled = true
  private var gestureRouter = NitroScrollGestureRouter()
  /// Stands for user scrolling in gesture relations. The user can't scroll this view while it is disabled.
  let scrollPan = NitroScrollPanGestureRecognizer()

  /// Called with the clip view's origin each time it moves, like `scrollViewDidScroll` on iOS: during
  /// user and programmatic scrolls, while bouncing, and when content insets move the origin.
  var onScroll: (any Callback<ScrollEvent, Void>)? {
    didSet {
      lastReportedOrigin = contentView.bounds.origin
      guard onScroll != nil else {
        // Posting stays on: subclasses may observe the same notification.
        if let scrollObserver {
          NotificationCenter.default.removeObserver(scrollObserver)
          self.scrollObserver = nil
        }
        return
      }
      // AppKit posts this for every origin change, including `NSClipView.scroll(to:)`, which skips
      // `reflectScrolledClipView(_:)`. Set it each time: `ScrollView` turns posting off again when its
      // deferred labels no longer need it and no callback is set.
      contentView.postsBoundsChangedNotifications = true
      guard scrollObserver == nil else { return }
      scrollObserver = NotificationCenter.default.addObserver(
        forName: NSView.boundsDidChangeNotification,
        object: contentView,
        queue: nil
      ) { [weak self] _ in
        self?.reportScrollIfMoved()
      }
    }
  }
  private var scrollObserver: NSObjectProtocol?
  private var lastReportedOrigin = CGPoint.zero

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
    if let scrollObserver {
      NotificationCenter.default.removeObserver(scrollObserver)
    }
  }

  /// Reports the origin when it moved since the last report. Size-only bounds changes are not scrolls.
  private func reportScrollIfMoved() {
    let origin = contentView.bounds.origin
    guard let onScroll, origin != lastReportedOrigin else { return }
    lastReportedOrigin = origin
    let event = ScrollEvent(contentOffset: Point(x: Double(origin.x), y: Double(origin.y)))
    do {
      try onScroll.callSync(event)
    } catch {
      UIErrorHandler.report(error)
    }
  }

  override var isFlipped: Bool { true }

  /// Content is laid out against the full bounds, as on iOS, so the scrollers always overlay it.
  /// AppKit sets every scroll view to the user's preferred style when that preference changes (for
  /// example when a mouse is connected), and legacy scrollers would shrink the clip view under
  /// content laid out for the full size.
  override var scrollerStyle: NSScroller.Style {
    get { super.scrollerStyle }
    set { super.scrollerStyle = .overlay }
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
      // Dragging a scroller is user scrolling too.
      if subview is NSScroller, !scrollPan.isEnabled { continue }
      if let hit = subview.hitTest(localPoint) {
        return hit
      }
    }
    return self
  }

  /// The far edges of the area the content scrolls over (see `FlippedClipView.documentRect`).
  var scrollableContentSize: CGSize {
    guard documentView != nil else { return .zero }
    let rect = contentView.documentRect
    return CGSize(width: max(0, rect.maxX), height: max(0, rect.maxY))
  }

  /// Whether this view scrolls along an axis. `towardStart` is a scroll toward the top or leading
  /// edge. Events this returns `false` for go to the enclosing scroll view.
  func canScroll(vertical: Bool, towardStart: Bool) -> Bool {
    let docSize = scrollableContentSize
    let visibleSize = contentView.bounds.size
    return vertical
      ? docSize.height > visibleSize.height + 0.5
      : docSize.width > visibleSize.width + 0.5
  }

  /// Called for each scroll-wheel event this view scrolls, before AppKit handles it.
  func willScroll(with event: NSEvent) {}

  override func scrollWheel(with event: NSEvent) {
    guard isUserInteractionEnabled, scrollPan.isEnabled else {
      nextResponder?.scrollWheel(with: event)
      return
    }

    switch gestureRouter.route(event, canScroll: canScroll(vertical:towardStart:)) {
    case .unrouted:
      break
    case .held:
      return
    case .current(let target):
      deliver(event, to: target)
      return
    case .released(let target, let events):
      for heldEvent in events {
        deliver(heldEvent, to: target)
      }
      return
    }

    // A mouse wheel has no gestures, so each event picks its own scroll view.
    let deltaX = event.scrollingDeltaX
    let deltaY = event.scrollingDeltaY
    let vertical = abs(deltaY) >= abs(deltaX)
    let delta = vertical ? deltaY : deltaX
    guard canScroll(vertical: vertical, towardStart: delta > 0) else {
      nextResponder?.scrollWheel(with: event)
      return
    }

    // At a scroll boundary, chain to an outer scroll view.
    let docRect = contentView.documentRect
    let visibleSize = contentView.bounds.size
    let origin = contentView.bounds.origin
    let offset = vertical ? origin.y : origin.x
    let minOffset = vertical ? docRect.minY - contentInsets.top : docRect.minX - contentInsets.left
    let maxOffset = vertical
      ? max(minOffset, docRect.maxY - visibleSize.height + contentInsets.bottom)
      : max(minOffset, docRect.maxX - visibleSize.width + contentInsets.right)
    if (delta > 0 && offset <= minOffset + 0.5) || (delta < 0 && offset >= maxOffset - 0.5) {
      nextResponder?.scrollWheel(with: event)
      return
    }

    willScroll(with: event)
    super.scrollWheel(with: event)
  }

  private func deliver(_ event: NSEvent, to target: NitroScrollEventTarget) {
    switch target {
    case .this:
      willScroll(with: event)
      super.scrollWheel(with: event)
    case .enclosing:
      nextResponder?.scrollWheel(with: event)
    }
  }
}
