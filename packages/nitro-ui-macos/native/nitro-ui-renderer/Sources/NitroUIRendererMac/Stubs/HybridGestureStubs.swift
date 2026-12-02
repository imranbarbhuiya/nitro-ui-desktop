internal import AppKit
internal import NitroModules

final class HybridPanGestureRecognizer: HybridPanGestureRecognizerSpec, HybridGestureRecognizer {
  let gestureRecognizer = NSPanGestureRecognizer()
  weak var owner: (any HybridViewSpec)?

  var maximumNumberOfTouches: Double {
    get { fatalError("PanGestureRecognizer is not implemented on macOS yet.") }
    set { fatalError("PanGestureRecognizer is not implemented on macOS yet.") }
  }

  var minimumNumberOfTouches: Double {
    get { fatalError("PanGestureRecognizer is not implemented on macOS yet.") }
    set { fatalError("PanGestureRecognizer is not implemented on macOS yet.") }
  }

  var gestureRecognizerShouldBegin: (any Callback<(any HybridPanGestureRecognizerSpec, any HybridViewSpec), Bool>)? {
    get { fatalError("PanGestureRecognizer is not implemented on macOS yet.") }
    set { fatalError("PanGestureRecognizer is not implemented on macOS yet.") }
  }

  var onPan: (any Callback<(any HybridPanGestureRecognizerSpec, any HybridViewSpec), Void>)? {
    get { fatalError("PanGestureRecognizer is not implemented on macOS yet.") }
    set { fatalError("PanGestureRecognizer is not implemented on macOS yet.") }
  }

  override init() throws {
    throw RuntimeError("PanGestureRecognizer is not implemented on macOS yet.")
  }

  func translation(inParent: any HybridViewSpec) throws -> Point {
    throw RuntimeError("PanGestureRecognizer is not implemented on macOS yet.")
  }

  func velocity(inParent: any HybridViewSpec) throws -> Point {
    throw RuntimeError("PanGestureRecognizer is not implemented on macOS yet.")
  }
}

final class HybridLongPressGestureRecognizer: HybridLongPressGestureRecognizerSpec, HybridGestureRecognizer {
  let gestureRecognizer = NSPressGestureRecognizer()
  weak var owner: (any HybridViewSpec)?

  var minimumPressDuration: Double {
    get { fatalError("LongPressGestureRecognizer is not implemented on macOS yet.") }
    set { fatalError("LongPressGestureRecognizer is not implemented on macOS yet.") }
  }

  var allowableMovement: Double {
    get { fatalError("LongPressGestureRecognizer is not implemented on macOS yet.") }
    set { fatalError("LongPressGestureRecognizer is not implemented on macOS yet.") }
  }

  var numberOfTapsRequired: Double {
    get { fatalError("LongPressGestureRecognizer is not implemented on macOS yet.") }
    set { fatalError("LongPressGestureRecognizer is not implemented on macOS yet.") }
  }

  var numberOfTouchesRequired: Double {
    get { fatalError("LongPressGestureRecognizer is not implemented on macOS yet.") }
    set { fatalError("LongPressGestureRecognizer is not implemented on macOS yet.") }
  }

  var gestureRecognizerShouldBegin: (any Callback<(any HybridLongPressGestureRecognizerSpec, any HybridViewSpec), Bool>)? {
    get { fatalError("LongPressGestureRecognizer is not implemented on macOS yet.") }
    set { fatalError("LongPressGestureRecognizer is not implemented on macOS yet.") }
  }

  var onLongPress: (any Callback<(any HybridLongPressGestureRecognizerSpec, any HybridViewSpec), Void>)? {
    get { fatalError("LongPressGestureRecognizer is not implemented on macOS yet.") }
    set { fatalError("LongPressGestureRecognizer is not implemented on macOS yet.") }
  }

  override init() throws {
    throw RuntimeError("LongPressGestureRecognizer is not implemented on macOS yet.")
  }
}
