internal import AppKit
internal import CoreGraphics
internal import NitroModules
internal import QuartzCore

final class NitroMaskedView: FlippedView {
  private var maskView: NSView?

  func setMaskView(_ view: NSView?) {
    if maskView === view {
      refreshMask()
      return
    }
    maskView = view
    refreshMask()
  }

  override func setFrameSize(_ newSize: NSSize) {
    super.setFrameSize(newSize)
    refreshMask()
  }

  override func layout() {
    super.layout()
    refreshMask()
  }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    refreshMask()
  }

  override func viewDidChangeBackingProperties() {
    super.viewDidChangeBackingProperties()
    refreshMask()
  }

  func refreshMask() {
    let hostLayer = ensureLayer()
    guard let maskView else {
      NitroAnimationContext.performWithoutImplicitAnimations {
        hostLayer.mask = nil
      }
      return
    }
    let scale = window?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor ?? 2
    maskView.layoutSubtreeIfNeeded()
    let maskLayer = buildSyncedLayerTree(for: maskView, scale: scale)
    NitroAnimationContext.performWithoutImplicitAnimations {
      maskLayer.frame = maskView.frame
      hostLayer.mask = maskLayer
    }
  }

  private func buildSyncedLayerTree(for view: NSView, scale: CGFloat) -> CALayer {
    if !view.wantsLayer {
      view.wantsLayer = true
    }
    let layer: CALayer
    if let flipped = view as? FlippedView {
      layer = flipped.ensureLayer()
    } else if let existing = view.layer {
      layer = existing
    } else {
      let created = view.makeBackingLayer()
      view.layer = created
      layer = created
    }

    NitroAnimationContext.performWithoutImplicitAnimations {
      layer.contentsScale = scale
      layer.frame = view.frame
      layer.opacity = Float(view.alphaValue)
      layer.isHidden = view.isHidden

      if let label = view as? LabelView {
        // Leaf label mask: keep layer non-flipped so the upright CGImage renders right-side up.
        layer.isGeometryFlipped = false
        layer.contents = renderLabelToCGImage(label, scale: scale)
      } else {
        layer.isGeometryFlipped = view.isFlipped
      }

      for subview in view.subviews {
        let sublayer = buildSyncedLayerTree(for: subview, scale: scale)
        if sublayer.superlayer !== layer {
          sublayer.removeFromSuperlayer()
          layer.addSublayer(sublayer)
        }
      }
    }
    return layer
  }

  private func renderLabelToCGImage(_ label: LabelView, scale: CGFloat) -> CGImage? {
    let width = Int(ceil(label.bounds.width * scale))
    let height = Int(ceil(label.bounds.height * scale))
    guard width > 0, height > 0 else { return nil }
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let bitmapInfo = CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
    guard let context = CGContext(
      data: nil,
      width: width,
      height: height,
      bitsPerComponent: 8,
      bytesPerRow: width * 4,
      space: colorSpace,
      bitmapInfo: bitmapInfo
    ) else {
      return nil
    }
    context.scaleBy(x: scale, y: scale)
    context.translateBy(x: 0, y: label.bounds.height)
    context.scaleBy(x: 1, y: -1)
    let graphicsContext = NSGraphicsContext(cgContext: context, flipped: true)
    let previous = NSGraphicsContext.current
    NSGraphicsContext.current = graphicsContext
    label.drawContentIgnoringDirtyRect()
    NSGraphicsContext.current = previous
    return context.makeImage()
  }
}

final class HybridMaskedView: HybridMaskedViewSpec {
  typealias AllowedChildrenType = any View

  let view = NitroMaskedView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []
  private var children: [NSView] = []

  override init() throws {
    try super.init()
  }

  func appendChild(child: any HybridViewSpec) throws {
    let childView = child.view
    children.removeAll { $0 === childView }
    children.append(childView)
    child.parentReference = self
    updateMask()
  }

  func insertBefore(child: any HybridViewSpec, beforeChild: any HybridViewSpec) throws {
    if child === beforeChild { return }
    let childView = child.view
    let beforeView = beforeChild.view
    guard children.contains(where: { $0 === beforeView }) else {
      throw RuntimeError("Mask sibling is missing.")
    }
    children.removeAll { $0 === childView }
    guard let index = children.firstIndex(where: { $0 === beforeView }) else {
      throw RuntimeError("Mask sibling is missing.")
    }
    children.insert(childView, at: index)
    child.parentReference = self
    updateMask()
  }

  func removeChild(child: any HybridViewSpec) throws {
    let childView = child.view
    children.removeAll { $0 === childView }
    childView.removeFromSuperview()
    child.parentReference = nil
    updateMask()
  }

  func afterUpdate() {
    view.refreshMask()
  }

  private func updateMask() {
    view.setMaskView(nil)
    for (index, child) in children.enumerated() {
      if index == 0 {
        child.removeFromSuperview()
        view.setMaskView(child)
      } else if child.superview !== view {
        view.addSubview(child)
      }
    }
    view.refreshMask()
  }
}
