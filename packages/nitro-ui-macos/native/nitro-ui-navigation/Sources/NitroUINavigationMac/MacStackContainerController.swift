internal import AppKit
internal import Foundation

/// Lightweight AppKit view-controller stack used by `NavigationStack` and each column of `NavigationSplit`.
final class MacStackContainerController: NSViewController {
  private(set) var viewControllers: [NSViewController] = []
  var onPopRequested: ((Int) -> Void)?
  var onTopViewControllerChanged: ((NSViewController?) -> Void)?

  var topViewController: NSViewController? {
    viewControllers.last
  }

  override func loadView() {
    let container = StackContainerView()
    container.onBackShortcut = { [weak self] in
      self?.requestPopOne() ?? false
    }
    self.view = container
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    syncTopView()
  }

  override func viewDidLayout() {
    super.viewDidLayout()
    if let top = viewControllers.last, top.view.superview === view {
      top.view.frame = view.bounds
    }
  }

  func setViewControllers(_ next: [NSViewController], animated: Bool) {
    _ = animated
    if viewControllers.count == next.count,
       zip(viewControllers, next).allSatisfy({ $0 === $1 }) {
      syncTopView()
      return
    }

    let previousTop = viewControllers.last
    for existing in viewControllers where !next.contains(where: { $0 === existing }) {
      existing.view.removeFromSuperview()
      existing.removeFromParent()
    }

    for controller in next where controller.parent !== self {
      if controller.parent != nil {
        controller.view.removeFromSuperview()
        controller.removeFromParent()
      }
      addChild(controller)
    }

    viewControllers = next
    syncTopView()

    if previousTop !== viewControllers.last {
      onTopViewControllerChanged?(viewControllers.last)
    }
  }

  @discardableResult
  func requestPopOne() -> Bool {
    guard viewControllers.count > 1 else { return false }
    let removed = viewControllers.removeLast()
    removed.view.removeFromSuperview()
    removed.removeFromParent()
    syncTopView()
    onTopViewControllerChanged?(viewControllers.last)
    onPopRequested?(1)
    return true
  }

  func detachAll() {
    for existing in viewControllers {
      existing.view.removeFromSuperview()
      existing.removeFromParent()
    }
    viewControllers.removeAll()
  }

  private func syncTopView() {
    guard isViewLoaded else { return }
    let top = viewControllers.last
    for controller in viewControllers where controller !== top {
      if controller.isViewLoaded && controller.view.superview === view {
        controller.view.removeFromSuperview()
      }
    }
    if let top {
      let topView = top.view
      if topView.superview !== view {
        topView.removeFromSuperview()
        topView.frame = view.bounds
        topView.autoresizingMask = [.width, .height]
        view.addSubview(topView)
      } else if topView.frame != view.bounds {
        topView.frame = view.bounds
      }
    }
  }
}

private final class StackContainerView: NSView {
  var onBackShortcut: (() -> Bool)?

  override var isFlipped: Bool { true }

  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    let flags = event.modifierFlags.intersection([.command, .option, .control, .shift])
    if flags == .command, event.charactersIgnoringModifiers == "[" {
      if onBackShortcut?() == true {
        return true
      }
    }
    return super.performKeyEquivalent(with: event)
  }

  override func cancelOperation(_ sender: Any?) {
    if window?.firstResponder is NSText {
      super.cancelOperation(sender)
      return
    }
    if onBackShortcut?() != true {
      super.cancelOperation(sender)
    }
  }
}
