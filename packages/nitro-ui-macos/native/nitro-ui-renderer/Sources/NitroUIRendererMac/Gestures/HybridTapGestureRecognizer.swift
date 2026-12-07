internal import AppKit
internal import NitroModules

private final class TapActionTarget: NSObject {
  let onTrigger: () -> Void

  init(onTrigger: @escaping () -> Void) {
    self.onTrigger = onTrigger
  }

  @objc func handleTap(_ recognizer: NitroTapGestureRecognizer) {
    onTrigger()
  }
}

/// Custom AppKit tap recognizer matching UIKit's `UITapGestureRecognizer` semantics:
/// - Transform-aware hit testing via `NitroViewGeometry`
/// - Honors `numberOfTapsRequired` and `numberOfTouchesRequired` (> 1 never fires for a 1-pointer mouse click)
/// - Deepest recognizer that agrees to begin claims the click on release; ancestors do not fire
///   simultaneously, but get the click when the deeper one declines
/// - Fails when the pointer drags outside bounds or beyond movement tolerance before mouse-up
final class NitroTapGestureRecognizer: NSGestureRecognizer, NitroShouldBeginRecognizer {
  var numberOfTapsRequired: Int = 1
  var numberOfTouchesRequired: Int = 1
  var accessibilityPressHandler: (() -> Bool)?
  var shouldBegin: (() -> Bool)?

  private var downWindowPoint: NSPoint?
  private var trackingClick = false
  private static weak var claimedMouseUpEvent: NSEvent?

  private static let maxDragDistance: CGFloat = 12

  override func mouseDown(with event: NSEvent) {
    guard isEnabled, let view = self.view else {
      state = .failed
      return
    }
    guard numberOfTouchesRequired <= 1 else {
      state = .failed
      return
    }
    guard let localPoint = NitroViewGeometry.convertWindowPoint(event.locationInWindow, to: view),
          view.bounds.contains(localPoint) else {
      state = .failed
      return
    }
    downWindowPoint = event.locationInWindow
    trackingClick = true
    state = .possible
  }

  override func mouseDragged(with event: NSEvent) {
    guard trackingClick, let view = self.view, let start = downWindowPoint else {
      return
    }
    let dx = event.locationInWindow.x - start.x
    let dy = event.locationInWindow.y - start.y
    if hypot(dx, dy) > Self.maxDragDistance {
      trackingClick = false
      state = .failed
      return
    }
    guard let localPoint = NitroViewGeometry.convertWindowPoint(event.locationInWindow, to: view),
          view.bounds.contains(localPoint) else {
      trackingClick = false
      state = .failed
      return
    }
  }

  override func mouseUp(with event: NSEvent) {
    guard trackingClick, isEnabled, let view = self.view else {
      return
    }
    trackingClick = false
    if let start = downWindowPoint {
      let dx = event.locationInWindow.x - start.x
      let dy = event.locationInWindow.y - start.y
      if hypot(dx, dy) > Self.maxDragDistance {
        state = .failed
        return
      }
    }
    guard let localPoint = NitroViewGeometry.convertWindowPoint(event.locationInWindow, to: view),
          view.bounds.contains(localPoint) else {
      state = .failed
      return
    }
    guard event.clickCount >= max(1, numberOfTapsRequired) else { return }
    // AppKit sends the mouse-up to the deepest view's recognizers first.
    if Self.claimedMouseUpEvent === event {
      state = .failed
      return
    }
    if let shouldBegin, !shouldBegin() {
      state = .failed
      return
    }
    Self.claimedMouseUpEvent = event
    state = .ended
  }

  override func reset() {
    super.reset()
    downWindowPoint = nil
    trackingClick = false
  }
}

final class HybridTapGestureRecognizer: HybridTapGestureRecognizerSpec, HybridGestureRecognizer {
  let gestureRecognizer = NitroTapGestureRecognizer()
  private var actionTarget: TapActionTarget?
  weak var owner: (any HybridViewSpec)?
  var gestureRecognizerShouldBegin: (any Callback<(any HybridTapGestureRecognizerSpec, any HybridViewSpec), Bool>)?
  var onTap: (any Callback<(any HybridTapGestureRecognizerSpec, any HybridViewSpec), Void>)?

  override init() throws {
    try super.init()
    let target = TapActionTarget { [weak self] in
      self?.handleTap()
    }
    actionTarget = target
    installShouldBegin { recognizer, view in
      try recognizer.gestureRecognizerShouldBegin?.callSync((recognizer, view)) ?? true
    }
    gestureRecognizer.target = target
    gestureRecognizer.action = #selector(TapActionTarget.handleTap(_:))
    gestureRecognizer.accessibilityPressHandler = { [weak self] in
      guard let self, self.gestureRecognizer.isEnabled, self.owner != nil else { return false }
      if let shouldBegin = self.gestureRecognizer.shouldBegin, !shouldBegin() {
        return false
      }
      self.handleTap()
      return true
    }
  }

  func dispose() {
    gestureRecognizer.accessibilityPressHandler = nil
    gestureRecognizer.shouldBegin = nil
    gestureRecognizerShouldBegin = nil
    onTap = nil
    actionTarget = nil
    disposeGestureRecognizer()
  }

  var numberOfTapsRequired: Double {
    get { Double(gestureRecognizer.numberOfTapsRequired) }
    set {
      do {
        gestureRecognizer.numberOfTapsRequired = try gestureCount(newValue, atLeast: 1, name: "numberOfTapsRequired")
      } catch {
        UIErrorHandler.report(error)
      }
    }
  }

  var numberOfTouchesRequired: Double {
    get { Double(gestureRecognizer.numberOfTouchesRequired) }
    set {
      do {
        gestureRecognizer.numberOfTouchesRequired = try gestureCount(newValue, atLeast: 1, name: "numberOfTouchesRequired")
      } catch {
        UIErrorHandler.report(error)
      }
    }
  }

  private func handleTap() {
    guard let owner else { return }
    do {
      try onTap?.callSync((self, owner))
    } catch {
      UIErrorHandler.report(error)
    }
  }
}
