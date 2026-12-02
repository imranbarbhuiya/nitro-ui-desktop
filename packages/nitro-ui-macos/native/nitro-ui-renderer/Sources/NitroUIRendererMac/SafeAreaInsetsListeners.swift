internal import Foundation
internal import NitroModules

// Accessed only on the main thread by AppKit and the JS runtime.
final class SafeAreaInsetsListeners {
  private var listeners: [UUID: (EdgeInsets) -> Void] = [:]

  func add(_ listener: @escaping (EdgeInsets) -> Void) -> ListenerSubscription {
    let id = UUID()
    listeners[id] = listener
    return ListenerSubscription(remove: .native { [weak self] in
      self?.listeners.removeValue(forKey: id)
    })
  }

  func emit(_ insets: EdgeInsets) {
    let currentListeners = Array(listeners.values)
    for listener in currentListeners {
      listener(insets)
    }
  }

  func removeAll() {
    listeners.removeAll()
  }
}
