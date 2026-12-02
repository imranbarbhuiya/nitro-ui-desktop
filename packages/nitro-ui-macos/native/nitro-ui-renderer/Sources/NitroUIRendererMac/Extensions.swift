internal import AppKit
internal import QuartzCore

extension Corner {
  func toCACornerMask() -> CACornerMask {
    // Flipped NSView layers have isGeometryFlipped == true, so minY is visual top.
    switch self {
    case .topleft:
      return .layerMinXMinYCorner
    case .topright:
      return .layerMaxXMinYCorner
    case .bottomleft:
      return .layerMinXMaxYCorner
    case .bottomright:
      return .layerMaxXMaxYCorner
    }
  }
}

extension CornerCurve {
  init(_ cornerCurve: CALayerCornerCurve) {
    switch cornerCurve {
    case .circular:
      self = .circular
    case .continuous:
      self = .continuous
    default:
      preconditionFailure("Unknown corner curve: \(cornerCurve.rawValue)")
    }
  }

  func toCALayerCornerCurve() -> CALayerCornerCurve {
    switch self {
    case .circular:
      return .circular
    case .continuous:
      return .continuous
    }
  }
}

extension EdgeInsets {
  init(_ edgeInsets: NSEdgeInsets) {
    self.init(
      top: Double(edgeInsets.top),
      right: Double(edgeInsets.right),
      bottom: Double(edgeInsets.bottom),
      left: Double(edgeInsets.left)
    )
  }
}

extension FontWeight {
  func toNSFontWeight() -> NSFont.Weight {
    switch self {
    case .regular: return .regular
    case .medium: return .medium
    case .semibold: return .semibold
    case .bold: return .bold
    }
  }
}

extension GestureRecognizerState {
  init(_ state: NSGestureRecognizer.State) {
    switch state {
    case .possible:
      self = .possible
    case .began:
      self = .began
    case .changed:
      self = .changed
    case .ended:
      self = .ended
    case .cancelled:
      self = .cancelled
    case .failed:
      self = .failed
    @unknown default:
      preconditionFailure("Unknown gesture recognizer state: \(state.rawValue)")
    }
  }
}

extension ModifierKey {
  func toNSEventModifierFlags() -> NSEvent.ModifierFlags {
    switch self {
    case .command: return .command
    case .alternate: return .option
    case .control: return .control
    case .shift: return .shift
    }
  }
}

extension [ModifierKey] {
  func toNSEventModifierFlags() -> NSEvent.ModifierFlags {
    return reduce(into: NSEvent.ModifierFlags()) { flags, modifier in
      flags.formUnion(modifier.toNSEventModifierFlags())
    }
  }
}
