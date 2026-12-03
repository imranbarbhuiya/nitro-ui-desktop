public import AppKit
internal import NitroModules

public protocol Window {
  var window: NSWindow { get }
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

  private static func makeSplashView(
    resourceName: String,
    bounds: NSRect
  ) throws -> (view: NSView, controller: NSViewController?) {
    let bundle = Bundle.main
    if bundle.path(forResource: resourceName, ofType: "storyboardc") != nil {
      let storyboard = NSStoryboard(name: NSStoryboard.Name(resourceName), bundle: bundle)
      if let vc = storyboard.instantiateInitialController() as? NSViewController {
        return (view: vc.view, controller: vc)
      }
      if let wc = storyboard.instantiateInitialController() as? NSWindowController,
         let content = wc.window?.contentView {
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

  private var isTextInputFirstResponder: Bool {
    firstResponder is NSText
  }

  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    if event.type == .keyDown,
       let controller = contentViewController as? CustomViewController,
       controller.handleKeyEvent(event, requireCommandOrControl: isTextInputFirstResponder) {
      return true
    }
    return super.performKeyEquivalent(with: event)
  }

  override func keyDown(with event: NSEvent) {
    if !isTextInputFirstResponder,
       let controller = contentViewController as? CustomViewController,
       controller.handleKeyEvent(event, requireCommandOrControl: false) {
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

  override func supplementalTarget(forAction action: Selector, sender: Any?) -> Any? {
    if let root = contentViewController,
       let target = Self.findResponder(in: root, forAction: action) {
      return target
    }
    return super.supplementalTarget(forAction: action, sender: sender)
  }

  private static func findResponder(
    in controller: NSViewController,
    forAction action: Selector
  ) -> NSViewController? {
    if controller.responds(to: action) {
      return controller
    }
    for child in controller.children {
      if let found = findResponder(in: child, forAction: action) {
        return found
      }
    }
    return nil
  }
}
