internal import Foundation
internal import NitroModules

// AppKit layout and JavaScript access this registry on the main thread.
final class SizeListeners {
  private var listeners: [UUID: any Callback<Size, Void>] = [:]
  private var previousSize: CGSize?

  init(initialSize: CGSize? = nil) {
    previousSize = initialSize
  }

  func add(_ listener: any Callback<Size, Void>, onEmpty: (() -> Void)? = nil) -> ListenerSubscription {
    let id = UUID()
    listeners[id] = listener
    let remove: any Callback<(), Void> = .native { [weak self] in
      guard let self, self.listeners.removeValue(forKey: id) != nil else { return }
      if self.listeners.isEmpty { onEmpty?() }
    }
    return ListenerSubscription(remove: remove)
  }

  func emitIfChanged(_ nativeSize: CGSize) {
    guard previousSize != nativeSize else { return }
    previousSize = nativeSize
    let size = Size(width: Double(nativeSize.width), height: Double(nativeSize.height))
    for listener in Array(listeners.values) {
      do {
        try listener.callSync(size)
      } catch {
        UIErrorHandler.report(error)
      }
    }
  }

  func removeAll() {
    listeners.removeAll()
  }
}
