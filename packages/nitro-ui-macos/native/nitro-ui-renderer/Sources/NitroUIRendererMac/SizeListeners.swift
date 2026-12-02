internal import Foundation
internal import NitroModules

// AppKit layout and JavaScript access this registry on the main thread.
final class SizeListeners {
  private var listeners: [UUID: (Size) -> Void] = [:]

  func add(_ listener: @escaping (Size) -> Void) -> ListenerSubscription {
    let id = UUID()
    listeners[id] = listener
    let remove: any Callback<(), Void> = .native { [weak self] in
      self?.listeners.removeValue(forKey: id)
    }
    return ListenerSubscription(remove: remove)
  }

  func emit(_ size: Size) {
    let currentListeners = Array(listeners.values)
    for listener in currentListeners {
      listener(size)
    }
  }

  func removeAll() {
    listeners.removeAll()
  }
}
