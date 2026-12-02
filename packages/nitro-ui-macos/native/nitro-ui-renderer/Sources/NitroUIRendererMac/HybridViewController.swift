public import AppKit
internal import Foundation
public import NitroModules

public final class HybridViewController: HybridViewControllerSpec {
  private let controller = CustomViewController()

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
    viewController.presentAsSheet(other.viewController)
    do {
      try completion.callSync()
    } catch {
      UIErrorHandler.report(error)
    }
  }

  public func dismiss(animated: Bool, completion: any Callback<(), Void>) throws {
    if let presenting = viewController.presentingViewController {
      presenting.dismiss(viewController)
    } else if let presented = viewController.presentedViewControllers?.last {
      viewController.dismiss(presented)
    }
    do {
      try completion.callSync()
    } catch {
      UIErrorHandler.report(error)
    }
  }

  public func addOnKeyPressedListener(
    key: String,
    modifiers: [ModifierKey],
    onPress: any Callback<(), Void>
  ) throws -> ListenerSubscription {
    throw RuntimeError("ViewController.addOnKeyPressedListener is not implemented on macOS yet.")
  }
}
