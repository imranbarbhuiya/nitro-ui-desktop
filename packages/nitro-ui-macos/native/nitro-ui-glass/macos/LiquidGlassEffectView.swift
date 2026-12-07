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
    let shouldAnimate = animatesChanges && !reduceMotion && window != nil
    let duration = animationDuration ?? 0.25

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
      // glass once the glass is opaque. A new NSGlassEffectView does not animate `animator().alphaValue` from 0,
      // so the layer's opacity is animated directly, under the "opacity" key AppKit uses for alpha changes.
      moveContentToHost()
      glassView.wantsLayer = true
      let startOpacity = newlyCreated ? 0 : (glassView.layer?.presentation()?.opacity ?? Float(glassView.alphaValue))
      NSAnimationContext.runAnimationGroup { context in
        context.duration = duration
        context.allowsImplicitAnimation = true
        applyProperties()
      }
      glassView.alphaValue = 1
      fade = .fadingIn
      fadeGeneration += 1
      let generation = fadeGeneration
      CATransaction.begin()
      CATransaction.setCompletionBlock { [weak self, weak glassView] in
        guard let self, let glassView, self.fadeGeneration == generation else { return }
        self.fade = .none
        self.embedContent(in: glassView)
      }
      let fadeIn = CABasicAnimation(keyPath: "opacity")
      fadeIn.fromValue = startOpacity
      fadeIn.toValue = 1
      fadeIn.duration = duration
      fadeIn.timingFunction = CAMediaTimingFunction(name: .default)
      glassView.layer?.add(fadeIn, forKey: "opacity")
      CATransaction.commit()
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
        fadeGeneration += 1
        let generation = fadeGeneration
        NSAnimationContext.runAnimationGroup { context in
          context.duration = duration
          glassView.animator().alphaValue = 0
        } completionHandler: { [weak self, weak glassView] in
          guard let self, let glassView, self.fadeGeneration == generation else { return }
          self.fade = .none
          self.removeGlassView(glassView)
        }
      }
    } else {
      moveContentToHost()
    }
    layer?.cornerRadius = glassCornerRadius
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
