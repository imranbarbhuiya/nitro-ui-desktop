internal import AppKit
internal import Foundation
internal import NitroModules

private final class LongPressActionTarget: NSObject {
  let onTrigger: () -> Void

  init(onTrigger: @escaping () -> Void) {
    self.onTrigger = onTrigger
  }

  @objc func handleLongPress(_ recognizer: NitroLongPressGestureRecognizer) {
    onTrigger()
  }
}

final class NitroLongPressGestureRecognizer: NSGestureRecognizer, NitroShouldBeginRecognizer, NitroPointerTrackingRecognizer {
  var minimumPressDuration: TimeInterval = 0.5
  var allowableMovement: CGFloat = 10.0
  var numberOfTapsRequired: Int = 0
  var numberOfTouchesRequired: Int = 1
  var shouldBegin: (() -> Bool)?

  private(set) var pointerWindowPoint: NSPoint?
  private var startWindowPoint: NSPoint?
  private var trackingPress = false
  private var waitsForNextClick = false
  private var timerWorkItem: DispatchWorkItem?

  deinit {
    timerWorkItem?.cancel()
  }

  override func mouseDown(with event: NSEvent) {
    cancelTimer()
    waitsForNextClick = false
    pointerWindowPoint = event.locationInWindow
    guard isEnabled, let view = self.view else {
      state = .failed
      return
    }
    guard numberOfTouchesRequired <= 1 else {
      state = .failed
      return
    }
    // The press is the last click of its group, so a click after a press starts the next group.
    guard completesClickGroup(event, of: numberOfTapsRequired + 1) else {
      waitsForNextClick = true
      state = .possible
      return
    }
    guard let localPoint = NitroViewGeometry.convertWindowPoint(event.locationInWindow, to: view),
          view.bounds.contains(localPoint) else {
      state = .failed
      return
    }
    startWindowPoint = event.locationInWindow
    trackingPress = true
    state = .possible

    let delay = max(0, minimumPressDuration)
    if delay == 0 {
      begin()
      return
    }
    let workItem = DispatchWorkItem { [weak self] in
      guard let self, self.trackingPress, self.isEnabled, self.state == .possible else {
        return
      }
      self.timerWorkItem = nil
      self.begin()
    }
    timerWorkItem = workItem
    DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: workItem)
  }

  private func begin() {
    if let shouldBegin, !shouldBegin() {
      trackingPress = false
      state = .failed
      return
    }
    state = .began
  }

  override func mouseDragged(with event: NSEvent) {
    guard trackingPress, isEnabled else { return }
    pointerWindowPoint = event.locationInWindow
    if state == .possible {
      if let start = startWindowPoint {
        let dx = event.locationInWindow.x - start.x
        let dy = event.locationInWindow.y - start.y
        if hypot(dx, dy) > allowableMovement {
          cancelTimer()
          trackingPress = false
          state = .failed
        }
      }
    } else if state == .began || state == .changed {
      state = .changed
    }
  }

  override func mouseUp(with event: NSEvent) {
    cancelTimer()
    if waitsForNextClick {
      failWithoutNextClick()
      return
    }
    guard trackingPress else { return }
    trackingPress = false
    pointerWindowPoint = event.locationInWindow
    if state == .began || state == .changed {
      state = .ended
    } else {
      state = .failed
    }
  }

  override func reset() {
    cancelTimer()
    super.reset()
    startWindowPoint = nil
    trackingPress = false
    waitsForNextClick = false
  }

  /// Fails once the next click before the press is overdue, so a gesture that waits for this one to fail can fire.
  private func failWithoutNextClick() {
    let workItem = DispatchWorkItem { [weak self] in
      guard let self, self.waitsForNextClick, self.state == .possible else { return }
      self.timerWorkItem = nil
      self.state = .failed
    }
    timerWorkItem = workItem
    DispatchQueue.main.asyncAfter(deadline: .now() + NSEvent.doubleClickInterval, execute: workItem)
  }

  private func cancelTimer() {
    timerWorkItem?.cancel()
    timerWorkItem = nil
  }
}

final class HybridLongPressGestureRecognizer: HybridLongPressGestureRecognizerSpec, HybridGestureRecognizer, RelatedGestureRecognizer {
  let gestureRecognizer = NitroLongPressGestureRecognizer()
  private var actionTarget: LongPressActionTarget?
  weak var owner: (any HybridViewSpec)?
  var gestureRecognizerShouldBegin: (any Callback<(any HybridLongPressGestureRecognizerSpec, any HybridViewSpec), Bool>)?
  var shouldRecognizeSimultaneouslyWith: (any Callback<(any HybridLongPressGestureRecognizerSpec, any HybridGestureRecognizerSpec), Bool>)?
  var shouldRequireFailureOf: (any Callback<(any HybridLongPressGestureRecognizerSpec, any HybridGestureRecognizerSpec), Bool>)?
  var shouldBeRequiredToFailBy: (any Callback<(any HybridLongPressGestureRecognizerSpec, any HybridGestureRecognizerSpec), Bool>)?
  var spec: any HybridLongPressGestureRecognizerSpec { self }
  private lazy var relationDelegate = GestureRelationDelegate(self)
  var onLongPress: (any Callback<(any HybridLongPressGestureRecognizerSpec, any HybridViewSpec), Void>)?

  override init() throws {
    try super.init()
    let target = LongPressActionTarget { [weak self] in
      self?.handleLongPress()
    }
    actionTarget = target
    installShouldBegin { recognizer, view in
      try recognizer.gestureRecognizerShouldBegin?.callSync((recognizer, view)) ?? true
    }
    gestureRecognizer.delegate = relationDelegate
    gestureRecognizer.target = target
    gestureRecognizer.action = #selector(LongPressActionTarget.handleLongPress(_:))
  }

  func dispose() {
    gestureRecognizer.shouldBegin = nil
    gestureRecognizerShouldBegin = nil
    shouldRecognizeSimultaneouslyWith = nil
    shouldRequireFailureOf = nil
    shouldBeRequiredToFailBy = nil
    onLongPress = nil
    actionTarget = nil
    disposeGestureRecognizer()
  }

  var minimumPressDuration: Double {
    get { gestureRecognizer.minimumPressDuration }
    set {
      do {
        gestureRecognizer.minimumPressDuration = try gestureLength(newValue, name: "minimumPressDuration")
      } catch {
        UIErrorHandler.report(error)
      }
    }
  }

  var allowableMovement: Double {
    get { Double(gestureRecognizer.allowableMovement) }
    set {
      do {
        gestureRecognizer.allowableMovement = CGFloat(try gestureLength(newValue, name: "allowableMovement"))
      } catch {
        UIErrorHandler.report(error)
      }
    }
  }

  var numberOfTapsRequired: Double {
    get { Double(gestureRecognizer.numberOfTapsRequired) }
    set {
      do {
        gestureRecognizer.numberOfTapsRequired = try gestureCount(newValue, atLeast: 0, name: "numberOfTapsRequired")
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

  private func handleLongPress() {
    guard let owner else { return }
    do {
      try onLongPress?.callSync((self, owner))
    } catch {
      UIErrorHandler.report(error)
    }
  }
}
