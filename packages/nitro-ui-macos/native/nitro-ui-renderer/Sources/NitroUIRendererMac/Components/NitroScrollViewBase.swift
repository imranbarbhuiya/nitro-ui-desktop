internal import AppKit

final class FlippedClipView: NSClipView {
  override var isFlipped: Bool { true }
}

/// What `ScrollView` and `List` share: a flipped clip view, overlay scrollers, transform-aware hit
/// testing, and scroll-wheel routing between nested scroll views.
class NitroScrollViewBase: NSScrollView, InteractionControllableView {
  var isUserInteractionEnabled = true
  private var gestureRouter = NitroScrollGestureRouter()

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
      if let hit = subview.hitTest(localPoint) {
        return hit
      }
    }
    return self
  }

  /// Whether this view scrolls along an axis. `towardStart` is a scroll toward the top or leading
  /// edge. Events this returns `false` for go to the enclosing scroll view.
  func canScroll(vertical: Bool, towardStart: Bool) -> Bool {
    let docSize = documentView?.frame.size ?? .zero
    let visibleSize = contentView.bounds.size
    return vertical
      ? docSize.height > visibleSize.height + 0.5
      : docSize.width > visibleSize.width + 0.5
  }

  /// Called for each scroll-wheel event this view scrolls, before AppKit handles it.
  func willScroll(with event: NSEvent) {}

  override func scrollWheel(with event: NSEvent) {
    guard isUserInteractionEnabled else {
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
    let docSize = documentView?.frame.size ?? .zero
    let visibleSize = contentView.bounds.size
    let origin = contentView.bounds.origin
    let offset = vertical ? origin.y : origin.x
    let minOffset = vertical ? -contentInsets.top : -contentInsets.left
    let maxOffset = vertical
      ? max(minOffset, docSize.height - visibleSize.height + contentInsets.bottom)
      : max(minOffset, docSize.width - visibleSize.width + contentInsets.right)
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
