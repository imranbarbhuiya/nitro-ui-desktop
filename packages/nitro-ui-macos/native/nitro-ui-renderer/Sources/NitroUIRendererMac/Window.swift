public import AppKit
internal import Foundation
internal import NitroModules

public protocol Window {
  var window: NSWindow { get }
}

/// A navigator controller that Escape and the window's back actions can pop.
@MainActor
public protocol NitroBackNavigating: AnyObject {
  /// Goes back one screen and returns whether there was one to go back from.
  func navigateBack() -> Bool
}

private final class SplashScreenOverlayView: FlippedView {
  override func hitTest(_ point: NSPoint) -> NSView? {
    guard !isHidden else { return nil }
    return bounds.contains(point) ? self : nil
  }

  override func isAccessibilityElement() -> Bool { false }
}

final class NitroWindow: NSWindow {
  override var canBecomeKey: Bool { true }
  override var canBecomeMain: Bool { true }

  private var splashOverlay: (resourceName: String, view: NSView, controller: NSViewController?)?
  /// The scene that lists this window while it is open.
  weak var scene: MacWindowScene?
  private var closedListeners: [UUID: () -> Void] = [:]

  func addOnClosedListener(_ listener: @escaping () -> Void) -> ListenerSubscription {
    let id = UUID()
    closedListeners[id] = listener
    return ListenerSubscription(remove: .native { [weak self] in
      self?.closedListeners.removeValue(forKey: id)
    })
  }

  func notifyClosedListeners() {
    let listeners = Array(closedListeners.values)
    closedListeners.removeAll()
    for listener in listeners {
      listener()
    }
  }

  func showSplashScreen(resourceName: String) throws {
    guard splashOverlay?.resourceName != resourceName else { return }
    guard let hostView = contentView else {
      throw RuntimeError("Cannot show splash screen before window contentView is ready.")
    }

    let resolved = try Self.makeSplashView(resourceName: resourceName, bounds: hostView.bounds)
    splashOverlay?.view.removeFromSuperview()

    let overlay = SplashScreenOverlayView(frame: hostView.bounds)
    overlay.setSystemBackgroundColor(.windowBackgroundColor)
    overlay.autoresizingMask = [.width, .height]
    overlay.setAccessibilityIdentifier("NitroSplashScreenOverlay")
    overlay.ensureLayer().zPosition = 100_000

    resolved.view.frame = overlay.bounds
    resolved.view.autoresizingMask = [.width, .height]
    overlay.addSubview(resolved.view)

    hostView.addSubview(overlay, positioned: .above, relativeTo: nil)
    splashOverlay = (resourceName: resourceName, view: overlay, controller: resolved.controller)
  }

  func hideSplashScreen() {
    guard let existing = splashOverlay else { return }
    contentView?.layoutSubtreeIfNeeded()
    existing.view.removeFromSuperview()
    splashOverlay = nil
  }

  var isShowingSplashScreen: Bool {
    splashOverlay != nil
  }

  override func close() {
    super.close()
    scene?.managedWindows.removeAll { $0 === self }
  }

  /// A closed window that is shown again, such as the main window reopened from the Dock, rejoins its scene.
  override func order(_ place: NSWindow.OrderingMode, relativeTo otherWin: Int) {
    super.order(place, relativeTo: otherWin)
    if place != .out, let scene, !scene.managedWindows.contains(where: { $0 === self }) {
      scene.managedWindows.append(self)
    }
  }

  /// Content views added after the splash screen sit above it in hit-testing order, so the splash
  /// swallows pointer events over the content itself. The title bar keeps working.
  override func sendEvent(_ event: NSEvent) {
    if isShowingSplashScreen, Self.pointerEvents.contains(event.type), let contentView,
       contentView.bounds.contains(contentView.convert(event.locationInWindow, from: nil)) {
      return
    }
    super.sendEvent(event)
  }

  private static let pointerEvents: Set<NSEvent.EventType> = [
    .leftMouseDown, .leftMouseUp, .leftMouseDragged,
    .rightMouseDown, .rightMouseUp, .rightMouseDragged,
    .otherMouseDown, .otherMouseUp, .otherMouseDragged,
    .scrollWheel, .magnify, .rotate, .swipe, .smartMagnify,
  ]

  private static func makeSplashView(
    resourceName: String,
    bounds: NSRect
  ) throws -> (view: NSView, controller: NSViewController?) {
    let bundle = Bundle.main
    if bundle.path(forResource: resourceName, ofType: "storyboardc") != nil {
      let storyboard = NSStoryboard(name: NSStoryboard.Name(resourceName), bundle: bundle)
      let initial = storyboard.instantiateInitialController()
      if let vc = initial as? NSViewController {
        return (view: vc.view, controller: vc)
      }
      if let wc = initial as? NSWindowController, let content = wc.window?.contentView {
        return (view: content, controller: wc.contentViewController)
      }
      throw RuntimeError("Splash screen storyboard '\(resourceName)' requires an initial view controller.")
    }

    if bundle.path(forResource: resourceName, ofType: "nib") != nil,
       let nib = NSNib(nibNamed: NSNib.Name(resourceName), bundle: bundle) {
      var topLevelObjects: NSArray?
      if nib.instantiate(withOwner: nil, topLevelObjects: &topLevelObjects),
         let objects = topLevelObjects as? [Any],
         let nibView = objects.compactMap({ $0 as? NSView }).first {
        return (view: nibView, controller: nil)
      }
    }

    if let image = BundledImage.load(named: resourceName, displayScale: NSScreen.main?.backingScaleFactor ?? 2)
      ?? bundle.image(forResource: NSImage.Name(resourceName))
      ?? NSImage(named: NSImage.Name(resourceName)) {
      let container = FlippedView(frame: bounds)
      container.setSystemBackgroundColor(.windowBackgroundColor)
      let imageView = NSImageView()
      imageView.image = image
      imageView.imageScaling = .scaleProportionallyDown
      imageView.translatesAutoresizingMaskIntoConstraints = false
      container.addSubview(imageView)
      NSLayoutConstraint.activate([
        imageView.centerXAnchor.constraint(equalTo: container.centerXAnchor),
        imageView.centerYAnchor.constraint(equalTo: container.centerYAnchor),
        imageView.widthAnchor.constraint(lessThanOrEqualToConstant: 240),
        imageView.heightAnchor.constraint(lessThanOrEqualToConstant: 240),
      ])
      return (view: container, controller: nil)
    }

    throw RuntimeError("Splash screen resource '\(resourceName)' was not found in the app bundle.")
  }

  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    if let controller = contentViewController, NitroKeyEvents.dispatch(event, from: controller) {
      return true
    }
    return super.performKeyEquivalent(with: event)
  }

  override func keyDown(with event: NSEvent) {
    if let controller = contentViewController, NitroKeyEvents.dispatch(event, from: controller) {
      return
    }
    if NitroKeyEvents.isEscape(event) {
      NitroKeyEvents.cancel(in: self)
      return
    }
    if event.keyCode == 48 || event.charactersIgnoringModifiers == "\t" {
      let forward = !event.modifierFlags.contains(.shift)
      if NitroKeyboardFocusRing.focusFirst(in: self, forward: forward) {
        return
      }
    }
    super.keyDown(with: event)
  }

  /// Escape that no responder handled goes back in the innermost visible navigator.
  override func cancelOperation(_ sender: Any?) {
    // Escape while typing belongs to the text field, never to navigation.
    if firstResponder is NSText { return }
    if let root = contentViewController {
      // A presented controller covers the window, so Escape goes back inside it and never beneath it.
      if let presented = Self.topmostPresented(in: root, window: self) {
        _ = Self.navigateBack(from: presented, in: self)
        return
      }
      if Self.navigateBack(from: root, in: self) {
        return
      }
    }
    // NSResponder has no cancelOperation(_:) of its own, so calling super would raise.
    nextResponder?.doCommand(by: #selector(NSResponder.cancelOperation(_:)))
  }

  override func supplementalTarget(forAction action: Selector, sender: Any?) -> Any? {
    if let root = contentViewController,
       let target = Self.findResponder(in: root, forAction: action, window: self) {
      return target
    }
    return super.supplementalTarget(forAction: action, sender: sender)
  }

  private static func isShown(_ controller: NSViewController, in window: NSWindow) -> Bool {
    controller.isViewLoaded && controller.view.window === window && !controller.view.isHiddenOrHasHiddenAncestor
  }

  private static func navigateBack(from controller: NSViewController, in window: NSWindow) -> Bool {
    guard isShown(controller, in: window) else { return false }
    for child in controller.children.reversed() where navigateBack(from: child, in: window) {
      return true
    }
    return (controller as? NitroBackNavigating)?.navigateBack() ?? false
  }

  /// The innermost controller presented over the window's content, if any.
  private static func topmostPresented(in controller: NSViewController, window: NSWindow) -> NSViewController? {
    guard isShown(controller, in: window) else { return nil }
    if let presented = controller.presentedViewControllers?.last, isShown(presented, in: window) {
      return topmostPresented(in: presented, window: window) ?? presented
    }
    for child in controller.children.reversed() {
      if let found = topmostPresented(in: child, window: window) {
        return found
      }
    }
    return nil
  }

  private static func findResponder(
    in controller: NSViewController,
    forAction action: Selector,
    window: NSWindow
  ) -> NSViewController? {
    guard isShown(controller, in: window) else { return nil }
    if controller.responds(to: action) {
      return controller
    }
    for child in controller.children {
      if let found = findResponder(in: child, forAction: action, window: window) {
        return found
      }
    }
    return nil
  }
}
