internal import AppKit
internal import Foundation
internal import NitroUIRenderer
internal import QuartzCore

/// Lightweight AppKit view-controller stack used by `NavigationStack` and each column of `NavigationSplit`.
final class MacStackContainerController: NSViewController, NitroBackNavigating {
  private(set) var viewControllers: [NSViewController] = []
  var onPopRequested: ((Int) -> Void)?
  var onTopViewControllerChanged: ((NSViewController?) -> Void)?
  var sharedElementIdForController: ((NSViewController) -> String?)?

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
    if viewControllers.count == next.count,
       zip(viewControllers, next).allSatisfy({ $0 === $1 }) {
      syncTopView()
      return
    }

    let previousTop = viewControllers.last
    let nextTop = next.last
    let isPop = next.count < viewControllers.count
    let transitionCapture = animated
      ? captureSharedElementSource(from: previousTop, to: nextTop, isPop: isPop)
      : nil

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

    if let transitionCapture, let nextTop {
      runSharedElementTransition(transitionCapture, to: nextTop)
    }

    if previousTop !== viewControllers.last {
      onTopViewControllerChanged?(viewControllers.last)
    }
  }

  func navigateBack() -> Bool {
    requestPopOne()
  }

  @discardableResult
  func requestPopOne() -> Bool {
    guard viewControllers.count > 1 else { return false }
    let removed = viewControllers.removeLast()
    let nextTop = viewControllers.last
    let transitionCapture = view.window != nil
      ? captureSharedElementSource(from: removed, to: nextTop, isPop: true)
      : nil
    removed.view.removeFromSuperview()
    removed.removeFromParent()
    syncTopView()
    if let transitionCapture, let nextTop {
      runSharedElementTransition(transitionCapture, to: nextTop)
    }
    onTopViewControllerChanged?(viewControllers.last)
    onPopRequested?(1)
    return true
  }

  private struct SharedElementTransitionCapture {
    let elementId: String
    let snapshot: NSImage
    let startFrame: NSRect
  }

  private func captureSharedElementSource(
    from outgoing: NSViewController?,
    to incoming: NSViewController?,
    isPop: Bool
  ) -> SharedElementTransitionCapture? {
    guard isViewLoaded, let outgoing, let incoming else { return nil }
    let elementId = isPop
      ? sharedElementIdForController?(outgoing)
      : sharedElementIdForController?(incoming)
    guard let elementId, elementId.isEmpty == false else { return nil }
    guard outgoing.isViewLoaded,
          let sourceView = NavigationSharedElementView.findElement(in: outgoing.view, id: elementId) else {
      return nil
    }
    let bounds = sourceView.bounds
    guard bounds.width > 0.5, bounds.height > 0.5,
          let rep = sourceView.bitmapImageRepForCachingDisplay(in: bounds) else {
      return nil
    }
    sourceView.cacheDisplay(in: bounds, to: rep)
    let snapshot = NSImage(size: bounds.size)
    snapshot.addRepresentation(rep)
    let startFrame = sourceView.convert(bounds, to: view)
    return SharedElementTransitionCapture(elementId: elementId, snapshot: snapshot, startFrame: startFrame)
  }

  private func runSharedElementTransition(
    _ capture: SharedElementTransitionCapture,
    to incoming: NSViewController,
    existingOverlay: NSImageView? = nil,
    attemptsRemaining: Int = 12
  ) {
    guard isViewLoaded, incoming.isViewLoaded, topViewController === incoming else {
      existingOverlay?.removeFromSuperview()
      return
    }
    view.layoutSubtreeIfNeeded()
    incoming.view.layoutSubtreeIfNeeded()

    let overlay: NSImageView
    if let existingOverlay {
      overlay = existingOverlay
    } else {
      let created = NSImageView(frame: capture.startFrame)
      created.identifier = NSUserInterfaceItemIdentifier("NitroSharedElementOverlay")
      created.image = capture.snapshot
      created.imageScaling = .scaleAxesIndependently
      created.wantsLayer = true
      created.layer?.zPosition = 9_999
      view.addSubview(created)
      overlay = created
    }

    // The incoming screen may not have laid out its shared element yet, so try again on the next frames.
    let retry = { [weak self, weak incoming, weak overlay] in
      guard attemptsRemaining > 0 else {
        overlay?.removeFromSuperview()
        return
      }
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.008) {
        guard let self, let incoming else {
          overlay?.removeFromSuperview()
          return
        }
        self.runSharedElementTransition(
          capture,
          to: incoming,
          existingOverlay: overlay,
          attemptsRemaining: attemptsRemaining - 1
        )
      }
    }
    guard let destinationView = NavigationSharedElementView.findElement(in: incoming.view, id: capture.elementId) else {
      retry()
      return
    }
    let endFrame = destinationView.convert(destinationView.bounds, to: view)
    guard endFrame.width > 0.5, endFrame.height > 0.5 else {
      retry()
      return
    }

    let destinationAlpha = destinationView.alphaValue
    destinationView.alphaValue = 0
    NSAnimationContext.runAnimationGroup({ context in
      context.duration = 0.24
      context.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
      overlay.animator().frame = endFrame
    }, completionHandler: {
      DispatchQueue.main.async {
        destinationView.alphaValue = destinationAlpha
        overlay.removeFromSuperview()
      }
    })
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
    // Nested stacks are subviews, so they get the shortcut first and the innermost stack goes back.
    if super.performKeyEquivalent(with: event) {
      return true
    }
    let flags = event.modifierFlags.intersection([.command, .option, .control, .shift])
    return flags == .command && event.charactersIgnoringModifiers == "[" && onBackShortcut?() == true
  }

  override func cancelOperation(_ sender: Any?) {
    // Escape while typing belongs to the text field.
    if window?.firstResponder is NSText { return }
    if onBackShortcut?() != true {
      // NSResponder has no cancelOperation(_:) of its own, so pass it on explicitly to an outer stack or the window.
      nextResponder?.doCommand(by: #selector(NSResponder.cancelOperation(_:)))
    }
  }
}
