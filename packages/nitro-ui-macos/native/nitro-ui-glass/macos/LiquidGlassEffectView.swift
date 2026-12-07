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

  func updateEffect() {
    let reduceMotion = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    let shouldAnimate = animatesChanges && !reduceMotion && window != nil
    let duration = animationDuration ?? 0.25

    if LiquidGlassSupport.isSupported, glassEffect != .none, #available(macOS 26.0, *) {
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

      if glassView.contentView !== contentHost {
        contentHost.removeFromSuperview()
        contentHost.frame = glassView.bounds
        glassView.contentView = contentHost
      }

      let style: NSGlassEffectView.Style = glassEffect == .clear ? .clear : .regular
      let applyProperties = {
        glassView.style = style
        glassView.tintColor = self.glassTintColor
        glassView.cornerRadius = self.glassCornerRadius
        if #available(macOS 27.0, *) {
          glassView.effectIsInteractive = self.isInteractive
        }
      }

      if shouldAnimate && newlyCreated {
        // Switching from `none` fades the new glass in instead of popping it.
        applyProperties()
        glassView.alphaValue = 1
        glassView.wantsLayer = true
        let fadeIn = CABasicAnimation(keyPath: "opacity")
        fadeIn.fromValue = 0
        fadeIn.toValue = 1
        fadeIn.duration = duration
        fadeIn.timingFunction = CAMediaTimingFunction(name: .default)
        glassView.layer?.add(fadeIn, forKey: "nitroGlassFadeIn")
      } else if shouldAnimate {
        // Also brings back a glass view that is still fading out.
        NSAnimationContext.runAnimationGroup { context in
          context.duration = duration
          context.allowsImplicitAnimation = true
          applyProperties()
          glassView.animator().alphaValue = 1
        }
      } else {
        applyProperties()
        glassView.alphaValue = 1
      }
      return
    }

    // Fallback plain view on macOS < 26, compatibility mode, or `effect === 'none'`.
    if #available(macOS 26.0, *), let glassView = glassViewStorage as? NSGlassEffectView,
       glassView.contentView === contentHost {
      glassView.contentView = nil
    }
    if contentHost.superview !== self {
      contentHost.removeFromSuperview()
      contentHost.frame = bounds
      addSubview(contentHost)
    }
    if #available(macOS 26.0, *), let glassView = glassViewStorage as? NSGlassEffectView {
      if shouldAnimate {
        // Fade the material out behind the content; a later switch back to glass reuses this view.
        NSAnimationContext.runAnimationGroup { context in
          context.duration = duration
          glassView.animator().alphaValue = 0
        } completionHandler: { [weak self, weak glassView] in
          guard let self, let glassView, self.glassViewStorage === glassView, self.glassEffect == .none else { return }
          self.removeGlassView(glassView)
        }
      } else {
        removeGlassView(glassView)
      }
    }
    layer?.cornerRadius = glassCornerRadius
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
