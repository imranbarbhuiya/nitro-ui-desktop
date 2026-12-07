internal import AppKit
internal import NitroModules
internal import QuartzCore

final class ImageShadowChain {
  let contentView = FlippedView()
  private(set) var root: FlippedView
  private(set) var stages: [FlippedView] = []
  private(set) var options: [DropShadowOptions]

  init(_ options: [DropShadowOptions], bounds: CGRect) throws {
    self.options = options
    root = contentView
    contentView.frame = bounds
    contentView.autoresizingMask = [.width, .height]
    contentView.isUserInteractionEnabled = false
    for shadow in options {
      guard shadow.offsetX.isFinite, shadow.offsetY.isFinite, shadow.standardDeviation.isFinite,
            shadow.standardDeviation >= 0 else {
        throw RuntimeError("Drop shadows require finite offsets and a nonnegative standard deviation.")
      }
      let color = try resolvedShadowColor(shadow.color)
      let stage = FlippedView(frame: bounds)
      stage.isUserInteractionEnabled = false
      stage.autoresizingMask = [.width, .height]
      stage.addSubview(root)
      let stageLayer = stage.ensureLayer()
      NitroAnimationContext.performWithoutImplicitAnimations {
        stageLayer.shadowColor = color
        stageLayer.shadowOpacity = 1
        stageLayer.shadowRadius = CGFloat(shadow.standardDeviation)
        stageLayer.shadowOffset = CGSize(width: CGFloat(shadow.offsetX), height: CGFloat(shadow.offsetY))
      }
      stages.append(stage)
      root = stage
    }
    let rootLayer = root.ensureLayer()
    NitroAnimationContext.performWithoutImplicitAnimations {
      rootLayer.shouldRasterize = true
    }
  }

  func updateAnimated(_ nextOptions: [DropShadowOptions], session: NitroAnimationSession) throws {
    for (stage, shadow) in zip(stages, nextOptions) {
      guard shadow.offsetX.isFinite, shadow.offsetY.isFinite, shadow.standardDeviation.isFinite,
            shadow.standardDeviation >= 0 else {
        throw RuntimeError("Drop shadows require finite offsets and a nonnegative standard deviation.")
      }
      let nextColor = try resolvedShadowColor(shadow.color)
      let nextRadius = CGFloat(shadow.standardDeviation)
      let nextOffset = CGSize(width: CGFloat(shadow.offsetX), height: CGFloat(shadow.offsetY))
      let stageLayer = stage.ensureLayer()

      let fromColor = session.currentPresentedValue(
        for: stageLayer,
        keyPath: "shadowColor",
        fallback: { stageLayer.shadowColor ?? nextColor }
      )
      let fromRadius = session.currentPresentedValue(
        for: stageLayer,
        keyPath: "shadowRadius",
        fallback: { stageLayer.shadowRadius }
      )
      let fromOffset = session.currentPresentedValue(
        for: stageLayer,
        keyPath: "shadowOffset",
        fallback: { NSValue(size: stageLayer.shadowOffset) }
      )
      NitroAnimationContext.performApplyingModel {
        stageLayer.shadowColor = nextColor
        stageLayer.shadowRadius = nextRadius
        stageLayer.shadowOffset = nextOffset
      }
      session.recordLayerChange(
        layer: stageLayer,
        keyPath: "shadowColor",
        fromValue: fromColor,
        readToValue: { [weak stageLayer] in stageLayer?.shadowColor ?? nextColor },
        syncModel: { [weak stageLayer] value in
          guard let stageLayer, let value else { return }
          let cfObject = value as AnyObject
          if CFGetTypeID(cfObject) == CGColor.typeID {
            stageLayer.shadowColor = (cfObject as! CGColor)
          }
        }
      )
      session.recordLayerChange(
        layer: stageLayer,
        keyPath: "shadowRadius",
        fromValue: fromRadius,
        readToValue: { [weak stageLayer] in stageLayer?.shadowRadius ?? nextRadius },
        syncModel: { [weak stageLayer] value in
          if let num = value as? NSNumber { stageLayer?.shadowRadius = CGFloat(num.doubleValue) }
        }
      )
      session.recordLayerChange(
        layer: stageLayer,
        keyPath: "shadowOffset",
        fromValue: fromOffset,
        readToValue: { [weak stageLayer] in NSValue(size: stageLayer?.shadowOffset ?? nextOffset) },
        syncModel: { [weak stageLayer] value in
          if let size = (value as? NSValue)?.sizeValue { stageLayer?.shadowOffset = size }
        }
      )
    }
    self.options = nextOptions
  }
}
