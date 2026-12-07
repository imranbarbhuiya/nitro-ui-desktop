public import AppKit
internal import Foundation
public import NitroModules

private final class NitroModalPresentationAnimator: NSObject, NSViewControllerPresentationAnimator {
  var presentAnimated: Bool
  var dismissAnimated: Bool = true
  var onPresentFinished: (() -> Void)?
  var onDismissFinished: (() -> Void)?

  init(presentAnimated: Bool, onPresentFinished: (() -> Void)?) {
    self.presentAnimated = presentAnimated
    self.onPresentFinished = onPresentFinished
    super.init()
  }

  func cancelForTeardown() {
    presentAnimated = false
    dismissAnimated = false
    onPresentFinished = nil
    onDismissFinished = nil
  }

  func animatePresentation(
    of viewController: NSViewController,
    from fromViewController: NSViewController
  ) {
    // Cover the whole window, like a full-screen presentation on iOS.
    let container = fromViewController.view.window?.contentView ?? fromViewController.view
    let presentedView = viewController.view
    presentedView.frame = container.bounds
    presentedView.autoresizingMask = [.width, .height]
    container.addSubview(presentedView)
    // Keys and Escape go to the presented controller, not to a view it covers.
    if let window = container.window, let focused = window.firstResponder as? NSView,
       !focused.isDescendant(of: presentedView) {
      window.makeFirstResponder(nil)
    }

    let completion = onPresentFinished
    onPresentFinished = nil

    if presentAnimated {
      presentedView.alphaValue = 0
      NSAnimationContext.runAnimationGroup({ context in
        context.duration = 0.25
        context.allowsImplicitAnimation = true
        presentedView.animator().alphaValue = 1
      }, completionHandler: {
        DispatchQueue.main.async {
          completion?()
        }
      })
    } else {
      presentedView.alphaValue = 1
      DispatchQueue.main.async {
        completion?()
      }
    }
  }

  func animateDismissal(
    of viewController: NSViewController,
    from fromViewController: NSViewController
  ) {
    let presentedView = viewController.view
    let completion = onDismissFinished
    onDismissFinished = nil

    if dismissAnimated {
      NSAnimationContext.runAnimationGroup({ context in
        context.duration = 0.25
        context.allowsImplicitAnimation = true
        presentedView.animator().alphaValue = 0
      }, completionHandler: {
        DispatchQueue.main.async {
          // Presenting the controller again while it faded out keeps its view.
          if viewController.presentingViewController == nil {
            presentedView.removeFromSuperview()
            presentedView.alphaValue = 1
          }
          completion?()
        }
      })
    } else {
      presentedView.removeFromSuperview()
      presentedView.alphaValue = 1
      DispatchQueue.main.async {
        completion?()
      }
    }
  }
}

public final class HybridViewController: HybridViewControllerSpec {
  private let controller = CustomViewController()
  private var presentationAnimators: [ObjectIdentifier: NitroModalPresentationAnimator] = [:]

  public var viewController: NSViewController {
    return controller
  }

  public override init() throws {
    try super.init()
  }

  // Created on first access so `viewController.view` isn't loaded at init.
  // Every read must return the same wrapper so its layout node keeps its children.
  private lazy var rootView = HybridView(view: viewController.view)

  public var view: any HybridViewSpec {
    return rootView
  }

  public var keyboardInset: Double {
    return 0
  }

  public func addOnKeyboardInsetChangedListener(
    listener: any Callback<Double, Void>
  ) throws -> ListenerSubscription {
    return ListenerSubscription(remove: .native {})
  }

  public func addOnSizeChangedListener(
    listener: any Callback<Size, Void>
  ) throws -> ListenerSubscription {
    return controller.addOnSizeChangedListener { size in
      do {
        try listener.callSync(size)
      } catch {
        UIErrorHandler.report(error)
      }
    }
  }

  public func addOnSafeAreaInsetsChangedListener(
    listener: any Callback<EdgeInsets, Void>
  ) throws -> ListenerSubscription {
    return controller.addOnSafeAreaInsetsChangedListener { insets in
      do {
        try listener.callSync(insets)
      } catch {
        UIErrorHandler.report(error)
      }
    }
  }

  public func present(
    other: any HybridViewControllerSpec,
    animated: Bool,
    completion: any Callback<(), Void>
  ) throws {
    let target = other.viewController
    guard target.presentingViewController == nil else {
      throw RuntimeError("Cannot present a ViewController that is already presented.")
    }
    let key = ObjectIdentifier(target)
    let animator = NitroModalPresentationAnimator(presentAnimated: animated) {
      Self.invokeCompletion(completion)
    }
    presentationAnimators[key] = animator
    if let customTarget = target as? CustomViewController {
      customTarget.presentationAnimator = animator
      customTarget.cancelPresentationAnimator = { [weak animator, weak self] in
        animator?.cancelForTeardown()
        self?.presentationAnimators.removeValue(forKey: key)
      }
      customTarget.onPresentationAnimatorDismissed = { [weak self, weak animator] in
        self?.forgetAnimator(animator, forKey: key)
      }
    }
    viewController.present(target, animator: animator)
  }

  public func dismiss(animated: Bool, completion: any Callback<(), Void>) throws {
    if let presented = viewController.presentedViewControllers?.last {
      let key = ObjectIdentifier(presented)
      if let animator = presentationAnimators[key] {
        animator.dismissAnimated = animated
        animator.onDismissFinished = { [weak self, weak animator] in
          self?.forgetAnimator(animator, forKey: key)
          Self.invokeCompletion(completion)
        }
        viewController.dismiss(presented)
      } else {
        viewController.dismiss(presented)
        DispatchQueue.main.async {
          Self.invokeCompletion(completion)
        }
      }
      return
    }

    if let presenting = viewController.presentingViewController {
      if let animator = controller.presentationAnimator as? NitroModalPresentationAnimator {
        animator.dismissAnimated = animated
        // The presenter that owns this animator forgets it when the fade-out ends, even if another presenter
        // shows the controller again meanwhile; that presenter's `forgetAnimator` only drops this animator.
        let presenterForgetsAnimator = controller.onPresentationAnimatorDismissed
        animator.onDismissFinished = { [weak controller, weak animator] in
          presenterForgetsAnimator?()
          // A presentation that started during the fade-out has its own animator; leave it alone.
          if let controller, let animator, controller.presentationAnimator === animator {
            controller.onPresentationAnimatorDismissed = nil
            controller.presentationAnimator = nil
          }
          Self.invokeCompletion(completion)
        }
        presenting.dismiss(viewController)
      } else {
        presenting.dismiss(viewController)
        DispatchQueue.main.async {
          Self.invokeCompletion(completion)
        }
      }
      return
    }

    // Nothing is presented: match iOS/Android by completing cleanly without throwing.
    DispatchQueue.main.async {
      Self.invokeCompletion(completion)
    }
  }

  public func addOnKeyPressedListener(
    key: String,
    modifiers: [ModifierKey],
    onPress: any Callback<(), Void>
  ) throws -> ListenerSubscription {
    return controller.addOnKeyPressedListener(key: key, modifiers: modifiers) {
      do {
        try onPress.callSync()
      } catch {
        UIErrorHandler.report(error)
      }
    }
  }

  /// Forgets `animator` unless the controller was presented again and `key` now has a newer animator.
  private func forgetAnimator(_ animator: NitroModalPresentationAnimator?, forKey key: ObjectIdentifier) {
    if let animator, presentationAnimators[key] === animator {
      presentationAnimators.removeValue(forKey: key)
    }
  }

  private static func invokeCompletion(_ completion: any Callback<(), Void>) {
    do {
      try completion.callSync()
    } catch {
      UIErrorHandler.report(error)
    }
  }
}
