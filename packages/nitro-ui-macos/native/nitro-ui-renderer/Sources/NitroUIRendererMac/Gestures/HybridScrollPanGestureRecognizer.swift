internal import AppKit
internal import NitroModules

/// Stands for the scrolling of a scroll view. AppKit scrolls from scroll-wheel events rather than a gesture recognizer,
/// so this one never recognizes and never competes with the gestures of a mouse. Disabling it stops user scrolling.
final class NitroScrollPanGestureRecognizer: NSGestureRecognizer {}

/// A scroll view's `panGestureRecognizer`, so gesture relations in JavaScript can refer to it.
final class HybridScrollPanGestureRecognizer: HybridGestureRecognizerSpec, HybridGestureRecognizer {
  let gestureRecognizer: NitroScrollPanGestureRecognizer
  weak var owner: (any HybridViewSpec)?

  init(_ gestureRecognizer: NitroScrollPanGestureRecognizer) throws {
    self.gestureRecognizer = gestureRecognizer
    try super.init()
  }
}
