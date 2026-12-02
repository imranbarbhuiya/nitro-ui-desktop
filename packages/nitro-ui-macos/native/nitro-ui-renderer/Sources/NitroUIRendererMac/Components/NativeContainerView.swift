internal import AppKit
internal import Foundation
internal import NitroModules
internal import QuartzCore

final class NativeContainerView: FlippedView {
  var requestedCornerRadius: CGFloat = 0 {
    didSet { updateCornerRadius() }
  }

  private var backgroundGradientLayer: CAGradientLayer?

  override var nitroBackgroundColor: NSColor? {
    didSet {
      backgroundGradientLayer?.removeFromSuperlayer()
      backgroundGradientLayer = nil
    }
  }

  override func setFrameSize(_ newSize: NSSize) {
    super.setFrameSize(newSize)
    updateCornerRadius()
    updateGradientFrame()
  }

  override func layout() {
    super.layout()
    updateCornerRadius()
    updateGradientFrame()
  }

  func setBackgroundGradient(_ gradient: LinearGradientOptions) throws {
    let colors = gradient.colors
    guard colors.count >= 2 else {
      throw RuntimeError("Linear gradients require at least two colors.")
    }
    let nativeColors = try colors.map { value -> CGColor in
      guard let rgba = UInt32(exactly: value) else {
        throw RuntimeError("Gradient colors must be integers in 0xRRGGBBAA format.")
      }
      return NSColor(rgba: rgba).cgColor
    }

    let nativeLocations: [NSNumber]?
    if let locations = gradient.locations {
      guard locations.count == colors.count else {
        throw RuntimeError("Gradient locations must match the number of colors.")
      }
      var previous = 0.0
      nativeLocations = try locations.map { location in
        guard location.isFinite && location >= previous && location <= 1 else {
          throw RuntimeError("Gradient locations must be ascending values between zero and one.")
        }
        previous = location
        return NSNumber(value: location)
      }
    } else {
      nativeLocations = nil
    }

    let start = gradient.start ?? Point(x: 0.5, y: 0)
    let end = gradient.end ?? Point(x: 0.5, y: 1)
    guard start.x.isFinite && start.y.isFinite && end.x.isFinite && end.y.isFinite else {
      throw RuntimeError("Gradient start and end coordinates must be finite.")
    }

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    let targetLayer = ensureLayer()
    let gradientLayer: CAGradientLayer
    if let existing = backgroundGradientLayer {
      gradientLayer = existing
    } else {
      nitroBackgroundColor = nil
      gradientLayer = CAGradientLayer()
      gradientLayer.frame = bounds
      gradientLayer.masksToBounds = true
      applyCorners(to: gradientLayer)
      gradientLayer.zPosition = -2
      targetLayer.insertSublayer(gradientLayer, at: 0)
      backgroundGradientLayer = gradientLayer
    }
    gradientLayer.colors = nativeColors
    gradientLayer.locations = nativeLocations
    gradientLayer.startPoint = CGPoint(x: start.x, y: start.y)
    gradientLayer.endPoint = CGPoint(x: end.x, y: end.y)
    CATransaction.commit()
  }

  func setBoxShadows(_ options: [BoxShadowOptions]) throws {
    if options.isEmpty {
      return
    }
    throw RuntimeError("ContainerView.setBoxShadows is not implemented on macOS yet.")
  }

  private func updateCornerRadius() {
    let shortestSide = min(bounds.width, bounds.height)
    let maximumRadius = shortestSide / 2
    let effectiveRadius = shortestSide > 0 ? min(requestedCornerRadius, maximumRadius) : requestedCornerRadius
    let content = ensureLayer()
    guard content.cornerRadius != effectiveRadius else { return }
    NitroAnimationContext.performWithoutImplicitAnimations {
      content.cornerRadius = effectiveRadius
    }
    updateBackgroundGradientCorners()
  }

  private func updateGradientFrame() {
    guard let gradientLayer = backgroundGradientLayer else { return }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    gradientLayer.frame = bounds
    CATransaction.commit()
  }

  func updateBackgroundGradientCorners() {
    guard let gradientLayer = backgroundGradientLayer else { return }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    applyCorners(to: gradientLayer)
    CATransaction.commit()
  }

  private func applyCorners(to gradientLayer: CAGradientLayer) {
    let content = ensureLayer()
    gradientLayer.cornerRadius = content.cornerRadius
    gradientLayer.maskedCorners = content.maskedCorners
    gradientLayer.cornerCurve = content.cornerCurve
  }
}
