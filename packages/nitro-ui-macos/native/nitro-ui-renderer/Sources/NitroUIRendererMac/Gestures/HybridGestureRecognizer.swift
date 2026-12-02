public import AppKit

public protocol HybridGestureRecognizer: AnyObject {
  associatedtype Recognizer: NSGestureRecognizer
  var gestureRecognizer: Recognizer { get }
  var owner: (any HybridViewSpec)? { get set }

  var numberOfTouches: Double { get }
  var isEnabled: Bool { get set }
  var state: GestureRecognizerState { get }
}

extension HybridGestureRecognizer {
  var numberOfTouches: Double {
    switch gestureRecognizer.state {
    case .began, .changed, .ended:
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
