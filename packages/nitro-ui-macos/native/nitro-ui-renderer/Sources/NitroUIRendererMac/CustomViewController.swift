internal import AppKit
internal import NitroModules

final class CustomViewController: NSViewController {
  private let safeAreaInsetsListeners = SafeAreaInsetsListeners()
  private let sizeListeners = SizeListeners()
  private var previousSize: CGSize?
  private var previousSafeAreaInsets: NSEdgeInsets?

  override func loadView() {
    let rootView = FlippedView()
    rootView.onFrameSizeChanged = { [weak self] size in
      self?.emitSizeIfChanged(size)
    }
    self.view = rootView
  }

  override func viewDidLayout() {
    super.viewDidLayout()
    emitSizeIfChanged(view.bounds.size)
    emitSafeAreaInsetsIfChanged(view.safeAreaInsets)
  }

  func addOnSizeChangedListener(_ listener: @escaping (Size) -> Void) -> ListenerSubscription {
    return sizeListeners.add(listener)
  }

  func addOnSafeAreaInsetsChangedListener(_ listener: @escaping (EdgeInsets) -> Void) -> ListenerSubscription {
    return safeAreaInsetsListeners.add(listener)
  }

  private func emitSizeIfChanged(_ size: CGSize) {
    guard previousSize != size else { return }
    previousSize = size
    sizeListeners.emit(Size(width: Double(size.width), height: Double(size.height)))
  }

  private func emitSafeAreaInsetsIfChanged(_ insets: NSEdgeInsets) {
    if let previous = previousSafeAreaInsets,
       previous.top == insets.top,
       previous.left == insets.left,
       previous.bottom == insets.bottom,
       previous.right == insets.right {
      return
    }
    previousSafeAreaInsets = insets
    safeAreaInsetsListeners.emit(EdgeInsets(insets))
  }
}
