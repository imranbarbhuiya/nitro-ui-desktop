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
  private var contentLayoutObservation: NSKeyValueObservation?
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
    // After the listeners, whose React updates lay the tree out themselves.
    LayoutRequests.shared.runFromLayout()
  }

  override func viewDidAppear() {
    super.viewDidAppear()
    // A toolbar or title bar change moves the safe area without laying the view out again.
    contentLayoutObservation = view.window?.observe(\.contentLayoutRect) { [weak self] _, _ in
      guard let self else { return }
      self.emitSafeAreaInsetsIfChanged(self.view.safeAreaInsets)
    }
  }

  override func viewDidDisappear() {
    super.viewDidDisappear()
    contentLayoutObservation = nil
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

  fileprivate func handleOwnKeyListeners(_ event: NSEvent, requireCommandOrControl: Bool) -> Bool {
    guard !keyPressedListeners.isEmpty else { return false }
    let relevantModifiers: NSEvent.ModifierFlags = [.command, .option, .control, .shift]
    let eventModifiers = event.modifierFlags.intersection(relevantModifiers)
    guard !requireCommandOrControl || eventModifiers.contains(.command) || eventModifiers.contains(.control),
          let eventKey = NitroKeyEvents.keyName(for: event) else {
      return false
    }
    let matching = keyPressedListeners.matching(key: eventKey, modifiers: eventModifiers)
    for handler in matching {
      handler()
    }
    return !matching.isEmpty
  }

  func invalidateForTeardown() {
    contentLayoutObservation = nil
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

/// Delivers key presses to `ViewController.addOnKeyPressedListener` listeners.
public enum NitroKeyEvents {
  /// Offers `event` to the listeners of `root` and every controller below it that is visible in `root`'s window,
  /// deepest first, so the innermost screen and the topmost presented controller win.
  @MainActor
  public static func dispatch(_ event: NSEvent, from root: NSViewController) -> Bool {
    guard event.type == .keyDown, root.isViewLoaded, let window = root.view.window else { return false }
    let requireCommandOrControl = window.firstResponder is NSText
    return dispatch(event, to: root, in: window, requireCommandOrControl: requireCommandOrControl)
  }

  @MainActor
  private static func dispatch(
    _ event: NSEvent,
    to controller: NSViewController,
    in window: NSWindow,
    requireCommandOrControl: Bool
  ) -> Bool {
    guard controller.isViewLoaded,
          controller.view.window === window,
          !controller.view.isHiddenOrHasHiddenAncestor else {
      return false
    }
    if let presented = controller.presentedViewControllers?.last,
       dispatch(event, to: presented, in: window, requireCommandOrControl: requireCommandOrControl) {
      return true
    }
    for child in controller.children.reversed()
    where dispatch(event, to: child, in: window, requireCommandOrControl: requireCommandOrControl) {
      return true
    }
    return (controller as? CustomViewController)?
      .handleOwnKeyListeners(event, requireCommandOrControl: requireCommandOrControl) ?? false
  }

  public static func isEscape(_ event: NSEvent) -> Bool {
    event.keyCode == 53 && event.modifierFlags.intersection([.command, .option, .control, .shift]).isEmpty
  }

  /// Sends `cancelOperation(_:)` up the responder chain from the window's first responder, which is what
  /// Escape means. Key events that reach a window's `keyDown(with:)` do not get that mapping on their own.
  @MainActor
  public static func cancel(in window: NSWindow) {
    let responder = window.firstResponder ?? window
    responder.doCommand(by: #selector(NSResponder.cancelOperation(_:)))
  }

  /// The key name a listener registers for: the character, or the iOS `UIKeyInput*` name for special keys.
  static func keyName(for event: NSEvent) -> String? {
    guard let characters = event.charactersIgnoringModifiers, let scalar = characters.unicodeScalars.first else {
      return nil
    }
    if let special = specialKeyNames[Int(scalar.value)] {
      return special.lowercased()
    }
    return characters.isEmpty ? nil : characters.lowercased()
  }

  private static let specialKeyNames: [Int: String] = {
    var names: [Int: String] = [
      NSUpArrowFunctionKey: "UIKeyInputUpArrow",
      NSDownArrowFunctionKey: "UIKeyInputDownArrow",
      NSLeftArrowFunctionKey: "UIKeyInputLeftArrow",
      NSRightArrowFunctionKey: "UIKeyInputRightArrow",
      NSPageUpFunctionKey: "UIKeyInputPageUp",
      NSPageDownFunctionKey: "UIKeyInputPageDown",
      NSHomeFunctionKey: "UIKeyInputHome",
      NSEndFunctionKey: "UIKeyInputEnd",
      0x1B: "UIKeyInputEscape",
      // UIKeyCommand.inputDelete is the backspace character.
      0x7F: "\u{8}",
      0x03: "\r",
    ]
    for index in 0 ..< 12 {
      names[NSF1FunctionKey + index] = "UIKeyInputF\(index + 1)"
    }
    return names
  }()
}

/// Tears down an AppKit window and its Nitro view hierarchy before runtime destruction or reload,
/// breaking listener/gesture cycles so old controllers, views, and runtimes deallocate cleanly.
public enum NitroWindowTeardown {
  /// Windows being torn down. Their views leave while the window is still on screen, so code that reacts to a view
  /// leaving, such as a navigator taking the toolbar back, checks here first. Main thread only.
  private static let windowsTearingDown = NSHashTable<NSWindow>.weakObjects()

  /// Whether `window` is being, or has been, torn down. Main thread only.
  public static func isTearingDown(_ window: NSWindow) -> Bool {
    return windowsTearingDown.contains(window)
  }

  @MainActor
  public static func teardown(_ window: NSWindow) {
    windowsTearingDown.add(window)
    for sheet in window.sheets.reversed() {
      window.endSheet(sheet, returnCode: .abort)
    }
    window.delegate = nil
    if let controller = window.contentViewController {
      invalidateControllerTree(controller)
    }
    if let contentView = window.contentView {
      stripSubtree(contentView)
    }
    window.contentViewController = nil
    window.contentView = nil
    // After the content is gone, so navigators leaving the window hand the toolbar back instead of
    // installing another one in it.
    window.toolbar = nil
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
    // Screens that are not on screen, such as other tabs or covered stack screens, are outside the
    // window's view tree, so each controller strips its own view.
    if controller.isViewLoaded {
      stripSubtree(controller.view)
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
    // Detaching the list's document below moves its clip view back to zero, and the list would bind the
    // rows there through the closing runtime.
    (view as? NativeListView)?.disconnectFromJS()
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
      // Detaching the document moves the clip view back to zero, which must not call into the closing runtime.
      (scrollView as? NitroScrollViewBase)?.onScroll = nil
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
