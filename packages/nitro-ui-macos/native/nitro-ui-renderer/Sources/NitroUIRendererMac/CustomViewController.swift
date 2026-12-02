public import AppKit
internal import Foundation
internal import NitroModules

private final class KeyPressedListeners {
  struct Entry {
    let key: String
    let modifiers: NSEvent.ModifierFlags
    let onPress: () -> Void
  }

  private var entries: [UUID: Entry] = [:]

  func add(key: String, modifiers: NSEvent.ModifierFlags, onPress: @escaping () -> Void) -> ListenerSubscription {
    let id = UUID()
    entries[id] = Entry(key: key, modifiers: modifiers, onPress: onPress)
    return ListenerSubscription(remove: .native { [weak self] in
      self?.entries.removeValue(forKey: id)
    })
  }

  func matching(key: String, modifiers: NSEvent.ModifierFlags) -> [() -> Void] {
    return entries.values
      .filter { $0.key == key && $0.modifiers == modifiers }
      .map(\.onPress)
  }

  var isEmpty: Bool { entries.isEmpty }

  func removeAll() {
    entries.removeAll()
  }
}

final class CustomViewController: NSViewController {
  private let safeAreaInsetsListeners = SafeAreaInsetsListeners()
  private let sizeListeners = SizeListeners()
  private let keyPressedListeners = KeyPressedListeners()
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

  func addOnKeyPressedListener(
    key: String,
    modifiers: [ModifierKey],
    onPress: @escaping () -> Void
  ) -> ListenerSubscription {
    return keyPressedListeners.add(
      key: key.lowercased(),
      modifiers: modifiers.toNSEventModifierFlags(),
      onPress: onPress
    )
  }

  func handleKeyEvent(_ event: NSEvent, requireCommandOrControl: Bool) -> Bool {
    // Check topmost presented controller first so modal shortcuts take precedence.
    if let presented = presentedViewControllers?.last {
      if Self.dispatchKeyEvent(event, to: presented, requireCommandOrControl: requireCommandOrControl) {
        return true
      }
    }
    if !keyPressedListeners.isEmpty {
      let relevantModifiers: NSEvent.ModifierFlags = [.command, .option, .control, .shift]
      let eventModifiers = event.modifierFlags.intersection(relevantModifiers)
      if !requireCommandOrControl || eventModifiers.contains(.command) || eventModifiers.contains(.control) {
        let eventKey = (event.charactersIgnoringModifiers ?? "").lowercased()
        if !eventKey.isEmpty {
          let matching = keyPressedListeners.matching(key: eventKey, modifiers: eventModifiers)
          if !matching.isEmpty {
            for handler in matching {
              handler()
            }
            return true
          }
        }
      }
    }
    for child in children.reversed() {
      if Self.dispatchKeyEvent(event, to: child, requireCommandOrControl: requireCommandOrControl) {
        return true
      }
    }
    return false
  }

  private static func dispatchKeyEvent(
    _ event: NSEvent,
    to controller: NSViewController,
    requireCommandOrControl: Bool
  ) -> Bool {
    if let custom = controller as? CustomViewController {
      return custom.handleKeyEvent(event, requireCommandOrControl: requireCommandOrControl)
    }
    if let presented = controller.presentedViewControllers?.last {
      if dispatchKeyEvent(event, to: presented, requireCommandOrControl: requireCommandOrControl) {
        return true
      }
    }
    for child in controller.children.reversed() {
      if dispatchKeyEvent(event, to: child, requireCommandOrControl: requireCommandOrControl) {
        return true
      }
    }
    return false
  }

  func invalidateForTeardown() {
    sizeListeners.removeAll()
    safeAreaInsetsListeners.removeAll()
    keyPressedListeners.removeAll()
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
    window.toolbar = nil
    if let controller = window.contentViewController {
      invalidateControllerTree(controller)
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
  private static func invalidateControllerTree(_ controller: NSViewController) {
    if let custom = controller as? CustomViewController {
      custom.invalidateForTeardown()
    }
    if let presented = controller.presentedViewControllers {
      for child in presented {
        invalidateControllerTree(child)
        controller.dismiss(child)
      }
    }
    for child in controller.children {
      invalidateControllerTree(child)
    }
  }

  @MainActor
  private static func stripSubtree(_ view: NSView) {
    // Do not mutate internal subviews or built-in recognizers owned by AppKit system controls/effects.
    if view is NSVisualEffectView
      || view is NSTextView
      || view is NSControl
      || view is NSProgressIndicator
      || view is NSTableView
      || view is NSTabView
      || view is NSSplitView {
      return
    }
    if #available(macOS 26.0, *) {
      if let glassView = view as? NSGlassEffectView {
        if let content = glassView.contentView {
          stripSubtree(content)
          glassView.contentView = nil
        }
        return
      }
      if let containerView = view as? NSGlassEffectContainerView {
        if let content = containerView.contentView {
          stripSubtree(content)
          containerView.contentView = nil
        }
        return
      }
    }
    if let scrollView = view as? NSScrollView {
      if let doc = scrollView.documentView {
        stripSubtree(doc)
        scrollView.documentView = nil
      }
      return
    }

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
