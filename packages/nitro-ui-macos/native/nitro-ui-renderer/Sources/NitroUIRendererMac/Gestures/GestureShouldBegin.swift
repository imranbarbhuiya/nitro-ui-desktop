internal import AppKit
internal import NitroModules

/// A recognizer asks this before it claims a mouse-down. The Nitro recognizers call it themselves
/// and set no `NSGestureRecognizerDelegate`, so AppKit never asks the JS callback a second time.
protocol NitroShouldBeginRecognizer: NSGestureRecognizer {
  var shouldBegin: (() -> Bool)? { get set }
}

extension HybridGestureRecognizer where Recognizer: NitroShouldBeginRecognizer {
  /// Routes the recognizer's begin check to the JS `gestureRecognizerShouldBegin` callback.
  func installShouldBegin(_ callback: @escaping (Self, any HybridViewSpec) throws -> Bool) {
    gestureRecognizer.shouldBegin = { [weak self] in
      guard let self, let view = self.owner else { return false }
      do {
        return try callback(self, view)
      } catch {
        UIErrorHandler.report(error)
        return false
      }
    }
  }
}

/// Converts a JS count to an `Int` without trapping on NaN or values outside `Int`'s range.
func gestureCount(_ value: Double, atLeast minimum: Int, name: String) throws -> Int {
  guard !value.isNaN else {
    throw RuntimeError("\(name) must be a number, got NaN.")
  }
  if value >= Double(Int.max) {
    return Int.max
  }
  return Int(max(value, Double(minimum)))
}
