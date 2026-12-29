public import AppKit

/// A recognizer that knows where the pointer of its gesture is. It keeps the last point after the gesture ends, for a
/// callback that AppKit delays until another gesture failed.
protocol NitroPointerTrackingRecognizer: NSGestureRecognizer {
  var pointerWindowPoint: NSPoint? { get }
}

/// Calls `onTrigger` when a recognizer sends its action.
final class GestureActionTarget: NSObject {
  let onTrigger: () -> Void

  init(onTrigger: @escaping () -> Void) {
    self.onTrigger = onTrigger
  }

  @objc func handle(_ recognizer: NSGestureRecognizer) {
    onTrigger()
  }
}

public protocol HybridGestureRecognizer: AnyObject {
  associatedtype Recognizer: NSGestureRecognizer
  var gestureRecognizer: Recognizer { get }
  var owner: (any HybridViewSpec)? { get set }

  var numberOfTouches: Double { get }
  var isEnabled: Bool { get set }
  var state: GestureRecognizerState { get }
  func location(inView: any HybridViewSpec) throws -> Point
}

extension HybridGestureRecognizer {
  var numberOfTouches: Double {
    switch gestureRecognizer.state {
    case .began, .changed:
      return 1
    default:
      return 0
    }
  }

  var isEnabled: Bool {
    get { gestureRecognizer.isEnabled }
    set { gestureRecognizer.isEnabled = newValue }
  }

  var state: GestureRecognizerState {
    GestureRecognizerState(gestureRecognizer.state)
  }

  func location(inView: any HybridViewSpec) throws -> Point {
    guard let tracking = gestureRecognizer as? any NitroPointerTrackingRecognizer,
          let windowPoint = tracking.pointerWindowPoint,
          let location = NitroViewGeometry.convertWindowPoint(windowPoint, to: inView.view) else {
      return Point(x: 0, y: 0)
    }
    return Point(x: Double(location.x), y: Double(location.y))
  }

  func disposeGestureRecognizer() {
    let recognizer = gestureRecognizer
    recognizer.target = nil
    recognizer.action = nil
    recognizer.delegate = nil
    recognizer.view?.removeGestureRecognizer(recognizer)
    owner?.gestureRecognizers.removeAll { $0.gestureRecognizer === recognizer }
    owner = nil
  }
}
