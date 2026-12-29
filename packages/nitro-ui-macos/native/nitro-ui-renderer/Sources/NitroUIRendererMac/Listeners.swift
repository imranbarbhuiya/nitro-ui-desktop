internal import Foundation
internal import NitroModules

// AppKit and JavaScript access this registry on the main thread.
/// The JavaScript listeners of one event.
final class Listeners<Value> {
  private var callbacks: [UUID: any Callback<Value, Void>] = [:]

  /// `onEmpty` runs when removing `listener` leaves no others.
  func add(_ listener: any Callback<Value, Void>, onEmpty: (() -> Void)? = nil) -> ListenerSubscription {
    let id = UUID()
    callbacks[id] = listener
    return ListenerSubscription(remove: .native { [weak self] in
      guard let self, self.callbacks.removeValue(forKey: id) != nil else { return }
      if self.callbacks.isEmpty { onEmpty?() }
    })
  }

  /// Calls every listener registered when the event starts, also those an earlier one removes meanwhile, and reports
  /// the errors they throw.
  func emit(_ value: Value) {
    for listener in Array(callbacks.values) {
      do {
        try listener.callSync(value)
      } catch {
        UIErrorHandler.report(error)
      }
    }
  }

  func removeAll() {
    callbacks.removeAll()
  }
}
