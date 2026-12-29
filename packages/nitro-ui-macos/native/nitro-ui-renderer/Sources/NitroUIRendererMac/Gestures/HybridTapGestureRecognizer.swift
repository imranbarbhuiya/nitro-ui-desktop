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
/// - Honors `numberOfTapsRequired`, on every Nth click of a run, and `numberOfTouchesRequired` (> 1 never fires for a
///   1-pointer mouse click)
/// - Deepest recognizer that agrees to begin claims the click on release; ancestors do not fire
///   simultaneously, but get the click when the deeper one declines
/// - Fails when the pointer drags outside bounds or beyond movement tolerance before mouse-up
final class NitroTapGestureRecognizer: NSGestureRecognizer, NitroShouldBeginRecognizer, NitroPointerTrackingRecognizer {
  var numberOfTapsRequired: Int = 1
  var numberOfTouchesRequired: Int = 1
  var accessibilityPressHandler: (() -> Bool)?
  var shouldBegin: (() -> Bool)?

  private(set) var pointerWindowPoint: NSPoint?
  private var downWindowPoint: NSPoint?
  private var trackingClick = false
  private var nextClickTimeout: DispatchWorkItem?
  private static var mouseUpClaim = GestureEventClaim()

  private static let maxDragDistance: CGFloat = 12

  deinit {
    nextClickTimeout?.cancel()
  }

  override func mouseDown(with event: NSEvent) {
    cancelNextClickTimeout()
    pointerWindowPoint = event.locationInWindow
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
    pointerWindowPoint = event.locationInWindow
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
    guard completesClickGroup(event, of: max(1, numberOfTapsRequired)) else {
      failWithoutNextClick()
      return
    }
    if !Self.mouseUpClaim.allows(self, for: event) {
      state = .failed
      return
    }
    if let shouldBegin, !shouldBegin() {
      state = .failed
      return
    }
    Self.mouseUpClaim.add(self, for: event)
    state = .ended
  }

  override func reset() {
    super.reset()
    cancelNextClickTimeout()
    downWindowPoint = nil
    trackingClick = false
  }

  /// Fails once the next click of a multi-click is overdue, so a gesture that waits for this one to fail can fire.
  private func failWithoutNextClick() {
    let timeout = DispatchWorkItem { [weak self] in
      guard let self, self.state == .possible else { return }
      self.nextClickTimeout = nil
      self.state = .failed
    }
    nextClickTimeout = timeout
    DispatchQueue.main.asyncAfter(deadline: .now() + NSEvent.doubleClickInterval, execute: timeout)
  }

  private func cancelNextClickTimeout() {
    nextClickTimeout?.cancel()
    nextClickTimeout = nil
  }

  /// As in UIKit, a view's one-click recognizer fires on each click of a double click and its two-click recognizer on
  /// the second, unless one of them waits for the other to fail.
  func isTapOnSameView(as other: NSGestureRecognizer) -> Bool {
    return other is NitroTapGestureRecognizer && other !== self && other.view === view
  }

  override func canPrevent(_ preventedGestureRecognizer: NSGestureRecognizer) -> Bool {
    return !isTapOnSameView(as: preventedGestureRecognizer) && !leavesWaiting(preventedGestureRecognizer)
      && !Self.mouseUpClaim.isClaimed(by: preventedGestureRecognizer) && super.canPrevent(preventedGestureRecognizer)
  }

  /// As in UIKit, a click leaves a recognizer that needs more clicks waiting for them: a double click on a view around it.
  func leavesWaiting(_ other: NSGestureRecognizer) -> Bool {
    guard let other = other as? NitroTapGestureRecognizer else { return false }
    return other.numberOfTapsRequired > numberOfTapsRequired
  }

  /// Places the pointer in the middle of the view, for a press that assistive technology performs.
  func movePointerToCenter() {
    guard let view else { return }
    pointerWindowPoint = view.convert(NSPoint(x: view.bounds.midX, y: view.bounds.midY), to: nil)
  }
}

final class HybridTapGestureRecognizer: HybridTapGestureRecognizerSpec, HybridGestureRecognizer, RelatedGestureRecognizer {
  let gestureRecognizer = NitroTapGestureRecognizer()
  private var actionTarget: TapActionTarget?
  weak var owner: (any HybridViewSpec)?
  var gestureRecognizerShouldBegin: (any Callback<(any HybridTapGestureRecognizerSpec, any HybridViewSpec), Bool>)?
  var shouldRecognizeSimultaneouslyWith: (any Callback<(any HybridTapGestureRecognizerSpec, any HybridGestureRecognizerSpec), Bool>)?
  var shouldRequireFailureOf: (any Callback<(any HybridTapGestureRecognizerSpec, any HybridGestureRecognizerSpec), Bool>)?
  var shouldBeRequiredToFailBy: (any Callback<(any HybridTapGestureRecognizerSpec, any HybridGestureRecognizerSpec), Bool>)?
  var spec: any HybridTapGestureRecognizerSpec { self }
  private lazy var relationDelegate = GestureRelationDelegate(self)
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
    gestureRecognizer.delegate = relationDelegate
    gestureRecognizer.target = target
    gestureRecognizer.action = #selector(TapActionTarget.handleTap(_:))
    gestureRecognizer.accessibilityPressHandler = { [weak self] in
      guard let self, self.gestureRecognizer.isEnabled, self.owner != nil else { return false }
      self.gestureRecognizer.movePointerToCenter()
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
    shouldRecognizeSimultaneouslyWith = nil
    shouldRequireFailureOf = nil
    shouldBeRequiredToFailBy = nil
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
