public import AppKit
internal import NitroModules

final class CustomViewController: NSViewController {
  private let safeAreaInsetsListeners = SafeAreaInsetsListeners()
  private let sizeListeners = SizeListeners()
  private var previousSize: CGSize?
  private var previousSafeAreaInsets: NSEdgeInsets?
  weak var presentationAnimator: (any NSViewControllerPresentationAnimator)?
  var onPresentationAnimatorDismissed: (() -> Void)?
  var cancelPresentationAnimator: (() -> Void)?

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

  func invalidateForTeardown() {
    sizeListeners.removeAll()
    safeAreaInsetsListeners.removeAll()
    cancelPresentationAnimator?()
    cancelPresentationAnimator = nil
    onPresentationAnimatorDismissed = nil
    presentationAnimator = nil
    if isViewLoaded {
      (view as? FlippedView)?.onFrameSizeChanged = nil
    }
    if let presented = presentedViewControllers {
      for child in presented {
        if let customChild = child as? CustomViewController {
          customChild.invalidateForTeardown()
        }
        dismiss(child)
      }
    }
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

/// Tears down an AppKit window and its Nitro view hierarchy before runtime destruction or reload,
/// breaking listener/gesture cycles so old controllers, views, and runtimes deallocate cleanly.
public enum NitroWindowTeardown {
  @MainActor
  public static func teardown(_ window: NSWindow) {
    window.delegate = nil
    if let controller = window.contentViewController as? CustomViewController {
      controller.invalidateForTeardown()
    }
    if let contentView = window.contentView {
      stripSubtree(contentView)
    }
    window.contentViewController = nil
    window.contentView = nil
    window.orderOut(nil)
    window.close()
    NSApp?.removeWindowsItem(window)
  }

  @MainActor
  private static func stripSubtree(_ view: NSView) {
    for recognizer in view.gestureRecognizers {
      recognizer.target = nil
      recognizer.action = nil
      recognizer.delegate = nil
      view.removeGestureRecognizer(recognizer)
    }
    for subview in view.subviews {
      stripSubtree(subview)
      subview.removeFromSuperview()
    }
  }
}
