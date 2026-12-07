internal import AppKit
internal import NitroUIRenderer
internal import QuartzCore

final class LiquidGlassHostView: FlippedView {
  let contentHost = FlippedView(frame: .zero)
  private var glassViewStorage: NSView?

  var glassEffect: LiquidGlassEffect = .regular
  var isInteractive = false
  var glassTintColor: NSColor?
  var glassCornerRadius: CGFloat = 0
  var animatesChanges = true
  var animationDuration: TimeInterval?

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    contentHost.autoresizingMask = [.width, .height]
    contentHost.frame = bounds
    addSubview(contentHost)
  }

  override func setFrameSize(_ newSize: NSSize) {
    super.setFrameSize(newSize)
    syncChildFrames()
  }

  override func layout() {
    super.layout()
    syncChildFrames()
  }

  private func syncChildFrames() {
    if let glassView = glassViewStorage {
      if glassView.frame != bounds {
        glassView.frame = bounds
      }
      if contentHost.frame != glassView.bounds {
        contentHost.frame = glassView.bounds
      }
    } else if contentHost.frame != bounds {
      contentHost.frame = bounds
    }
  }

  private enum Fade {
    case none
    case fadingIn
    case fadingOut
  }

  private var fade = Fade.none
  /// Bumped for every fade, so the completion of a fade that was superseded does nothing.
  private var fadeGeneration = 0

  func updateEffect() {
    let reduceMotion = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    let duration = animationDuration ?? 0.25
    // A zero, negative or non-finite duration applies changes at once.
    let shouldAnimate = animatesChanges && !reduceMotion && window != nil && duration.isFinite && duration > 0

    if LiquidGlassSupport.isSupported, glassEffect != .none, #available(macOS 26.0, *) {
      showGlass(animated: shouldAnimate, duration: duration)
    } else {
      hideGlass(animated: shouldAnimate, duration: duration)
    }
  }

  @available(macOS 26.0, *)
  private func showGlass(animated: Bool, duration: TimeInterval) {
    let glassView: NSGlassEffectView
    let newlyCreated: Bool
    if let existing = glassViewStorage as? NSGlassEffectView {
      glassView = existing
      newlyCreated = false
    } else {
      let created = NSGlassEffectView(frame: bounds)
      created.autoresizingMask = [.width, .height]
      glassViewStorage = created
      glassView = created
      newlyCreated = true
    }
    if glassView.superview !== self {
      addSubview(glassView, positioned: .below, relativeTo: nil)
    }
    glassView.frame = bounds

    let style: NSGlassEffectView.Style = glassEffect == .clear ? .clear : .regular
    let applyProperties = {
      glassView.style = style
      glassView.tintColor = self.glassTintColor
      glassView.cornerRadius = self.glassCornerRadius
      if #available(macOS 27.0, *) {
        glassView.effectIsInteractive = self.isInteractive
      }
    }

    guard animated else {
      stopFade(of: glassView)
      applyProperties()
      glassView.alphaValue = 1
      embedContent(in: glassView)
      return
    }
    if newlyCreated || fade == .fadingOut {
      // Fade the material in behind the content, which stays visible above it, then move the content into the
      // glass once the glass is opaque. New glass starts out fully configured; glass that was fading out
      // animates back to the current props.
      moveContentToHost()
      if newlyCreated {
        applyProperties()
      } else {
        NSAnimationContext.runAnimationGroup { context in
          context.duration = duration
          context.allowsImplicitAnimation = true
          applyProperties()
        }
      }
      fade = .fadingIn
      fadeOpacity(of: glassView, from: newlyCreated ? 0 : nil, to: 1, duration: duration) { [weak self] in
        self?.embedContent(in: glassView)
      }
      return
    }
    // Other prop changes, including during a fade-in, animate the glass without touching the fade.
    NSAnimationContext.runAnimationGroup { context in
      context.duration = duration
      context.allowsImplicitAnimation = true
      applyProperties()
    }
    if fade == .none {
      embedContent(in: glassView)
    }
  }

  /// Plain view on macOS < 26, in compatibility mode, or for `effect === 'none'`.
  private func hideGlass(animated: Bool, duration: TimeInterval) {
    if #available(macOS 26.0, *), let glassView = glassViewStorage as? NSGlassEffectView {
      // The content stays visible above the glass while the material fades out.
      moveContentToHost()
      if !animated {
        stopFade(of: glassView)
        removeGlassView(glassView)
      } else if fade != .fadingOut {
        fade = .fadingOut
        fadeOpacity(of: glassView, from: nil, to: 0, duration: duration) { [weak self] in
          self?.removeGlassView(glassView)
        }
      }
    } else {
      moveContentToHost()
    }
    layer?.cornerRadius = glassCornerRadius
  }

  /// Animates the glass layer's opacity from `start`, or from what is on screen now, to `end`, then runs `completion`
  /// unless a later fade or a snap replaced this one. A new NSGlassEffectView does not animate
  /// `animator().alphaValue`, and the animator starts from the model alpha rather than a fade in flight, so the
  /// layer is animated directly under the "opacity" key AppKit uses for alpha changes.
  @available(macOS 26.0, *)
  private func fadeOpacity(
    of glassView: NSGlassEffectView,
    from start: Float?,
    to end: Float,
    duration: TimeInterval,
    completion: @escaping () -> Void
  ) {
    glassView.wantsLayer = true
    let startOpacity = start ?? glassView.layer?.presentation()?.opacity ?? Float(glassView.alphaValue)
    glassView.alphaValue = CGFloat(end)
    fadeGeneration += 1
    let generation = fadeGeneration
    CATransaction.begin()
    CATransaction.setCompletionBlock { [weak self] in
      guard let self, self.fadeGeneration == generation else { return }
      self.fade = .none
      completion()
    }
    let animation = CABasicAnimation(keyPath: "opacity")
    animation.fromValue = startOpacity
    animation.toValue = end
    animation.duration = duration
    animation.timingFunction = CAMediaTimingFunction(name: .default)
    glassView.layer?.add(animation, forKey: "opacity")
    CATransaction.commit()
  }

  @available(macOS 26.0, *)
  private func embedContent(in glassView: NSGlassEffectView) {
    guard glassView.contentView !== contentHost else { return }
    contentHost.removeFromSuperview()
    contentHost.frame = glassView.bounds
    glassView.contentView = contentHost
  }

  /// Puts the content directly in this view, above the glass.
  private func moveContentToHost() {
    if #available(macOS 26.0, *), let glassView = glassViewStorage as? NSGlassEffectView,
       glassView.contentView === contentHost {
      glassView.contentView = nil
    }
    guard contentHost.superview !== self else { return }
    contentHost.removeFromSuperview()
    contentHost.frame = bounds
    addSubview(contentHost)
  }

  /// Ends a running fade where it is: its completion no longer applies, and the opacity animation is removed so
  /// the view shows the alpha set next.
  @available(macOS 26.0, *)
  private func stopFade(of glassView: NSGlassEffectView) {
    guard fade != .none else { return }
    fade = .none
    fadeGeneration += 1
    glassView.layer?.removeAnimation(forKey: "opacity")
  }

  @available(macOS 26.0, *)
  private func removeGlassView(_ glassView: NSGlassEffectView) {
    glassView.removeFromSuperview()
    glassViewStorage = nil
  }

  func applyColorScheme(_ scheme: LiquidGlassColorScheme) {
    switch scheme {
    case .light:
      appearance = NSAppearance(named: .aqua)
    case .dark:
      appearance = NSAppearance(named: .darkAqua)
    case .system:
      appearance = nil
    }
  }
}

final class LiquidGlassContainerHostView: FlippedView {
  let contentHost = FlippedView(frame: .zero)
  private var containerStorage: NSView?

  var spacing: CGFloat = 0 {
    didSet {
      updateEffect()
    }
  }

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    contentHost.autoresizingMask = [.width, .height]
    contentHost.frame = bounds
    if LiquidGlassSupport.isSupported, #available(macOS 26.0, *) {
      let container = NSGlassEffectContainerView(frame: bounds)
      container.autoresizingMask = [.width, .height]
      container.contentView = contentHost
      addSubview(container)
      containerStorage = container
    } else {
      addSubview(contentHost)
    }
  }

  override func setFrameSize(_ newSize: NSSize) {
    super.setFrameSize(newSize)
    syncChildFrames()
  }

  override func layout() {
    super.layout()
    syncChildFrames()
  }

  private func syncChildFrames() {
    if let container = containerStorage {
      if container.frame != bounds {
        container.frame = bounds
      }
      if contentHost.frame != container.bounds {
        contentHost.frame = container.bounds
      }
    } else if contentHost.frame != bounds {
      contentHost.frame = bounds
    }
  }

  func updateEffect() {
    guard LiquidGlassSupport.isSupported, #available(macOS 26.0, *) else {
      return
    }
    if let container = containerStorage as? NSGlassEffectContainerView {
      container.spacing = spacing
    }
  }
}
