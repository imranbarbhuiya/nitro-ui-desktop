internal import Foundation
internal import NitroModules

// AppKit layout and JavaScript access this registry on the main thread.
final class SizeListeners {
  private let listeners = Listeners<Size>()
  private var previousSize: CGSize?

  init(initialSize: CGSize? = nil) {
    previousSize = initialSize
  }

  func add(_ listener: any Callback<Size, Void>, onEmpty: (() -> Void)? = nil) -> ListenerSubscription {
    return listeners.add(listener, onEmpty: onEmpty)
  }

  func emitIfChanged(_ nativeSize: CGSize) {
    guard previousSize != nativeSize else { return }
    previousSize = nativeSize
    listeners.emit(Size(width: Double(nativeSize.width), height: Double(nativeSize.height)))
  }

  func removeAll() {
    listeners.removeAll()
  }
}
