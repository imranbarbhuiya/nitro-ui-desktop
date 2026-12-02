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
    let shouldAnimate = animatesChanges && !reduceMotion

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
        addSubview(glassView)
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

      if shouldAnimate && !newlyCreated {
        NSAnimationContext.runAnimationGroup { context in
          context.duration = animationDuration ?? 0.25
          context.allowsImplicitAnimation = true
          applyProperties()
        }
      } else {
        applyProperties()
      }
      return
    }

    // Fallback plain view on macOS < 26, compatibility mode, or `effect === 'none'`.
    if #available(macOS 26.0, *), let glassView = glassViewStorage as? NSGlassEffectView {
      if glassView.contentView === contentHost {
        glassView.contentView = nil
      }
      glassView.removeFromSuperview()
      glassViewStorage = nil
    }
    if contentHost.superview !== self {
      contentHost.removeFromSuperview()
      contentHost.frame = bounds
      addSubview(contentHost)
    }
    layer?.cornerRadius = glassCornerRadius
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
