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

final class NitroLongPressGestureRecognizer: NSGestureRecognizer {
  var minimumPressDuration: TimeInterval = 0.5
  var allowableMovement: CGFloat = 10.0
  var numberOfTapsRequired: Int = 0
  var numberOfTouchesRequired: Int = 1

  private var startWindowPoint: NSPoint?
  private var trackingPress = false
  private var timerWorkItem: DispatchWorkItem?

  deinit {
    timerWorkItem?.cancel()
  }

  override func mouseDown(with event: NSEvent) {
    cancelTimer()
    guard isEnabled, let view = self.view else {
      state = .failed
      return
    }
    guard numberOfTouchesRequired <= 1 else {
      state = .failed
      return
    }
    guard event.clickCount >= numberOfTapsRequired + 1 else {
      state = .possible
      return
    }
    guard let localPoint = NitroViewGeometry.convertWindowPoint(event.locationInWindow, to: view),
          view.bounds.contains(localPoint) else {
      state = .failed
      return
    }
    if let shouldBegin = delegate?.gestureRecognizerShouldBegin?(self), !shouldBegin {
      state = .failed
      return
    }

    startWindowPoint = event.locationInWindow
    trackingPress = true
    state = .possible

    let delay = max(0, minimumPressDuration)
    if delay == 0 {
      state = .began
      return
    }
    let workItem = DispatchWorkItem { [weak self] in
      guard let self, self.trackingPress, self.isEnabled, self.state == .possible else {
        return
      }
      self.timerWorkItem = nil
      self.state = .began
    }
    timerWorkItem = workItem
    DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: workItem)
  }

  override func mouseDragged(with event: NSEvent) {
    guard trackingPress, isEnabled else { return }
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
    guard trackingPress else { return }
    trackingPress = false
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
  }

  private func cancelTimer() {
    timerWorkItem?.cancel()
    timerWorkItem = nil
  }
}

final class HybridLongPressGestureRecognizer: HybridLongPressGestureRecognizerSpec, HybridGestureRecognizer {
  let gestureRecognizer = NitroLongPressGestureRecognizer()
  private lazy var recognitionDelegate = GestureRecognizerDelegate(self) { recognizer, view in
    try recognizer.gestureRecognizerShouldBegin?.callSync((recognizer, view)) ?? true
  }
  private var actionTarget: LongPressActionTarget?
  weak var owner: (any HybridViewSpec)?
  var gestureRecognizerShouldBegin: (any Callback<(any HybridLongPressGestureRecognizerSpec, any HybridViewSpec), Bool>)?
  var onLongPress: (any Callback<(any HybridLongPressGestureRecognizerSpec, any HybridViewSpec), Void>)?

  override init() throws {
    try super.init()
    let target = LongPressActionTarget { [weak self] in
      self?.handleLongPress()
    }
    actionTarget = target
    gestureRecognizer.delegate = recognitionDelegate
    gestureRecognizer.target = target
    gestureRecognizer.action = #selector(LongPressActionTarget.handleLongPress(_:))
  }

  func dispose() {
    gestureRecognizerShouldBegin = nil
    onLongPress = nil
    actionTarget = nil
    disposeGestureRecognizer()
  }

  var minimumPressDuration: Double {
    get { gestureRecognizer.minimumPressDuration }
    set { gestureRecognizer.minimumPressDuration = max(0, newValue) }
  }

  var allowableMovement: Double {
    get { Double(gestureRecognizer.allowableMovement) }
    set { gestureRecognizer.allowableMovement = CGFloat(max(0, newValue)) }
  }

  var numberOfTapsRequired: Double {
    get { Double(gestureRecognizer.numberOfTapsRequired) }
    set { gestureRecognizer.numberOfTapsRequired = max(0, Int(newValue)) }
  }

  var numberOfTouchesRequired: Double {
    get { Double(gestureRecognizer.numberOfTouchesRequired) }
    set { gestureRecognizer.numberOfTouchesRequired = max(1, Int(newValue)) }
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
