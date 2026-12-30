internal import AppKit
internal import CoreGraphics
internal import NitroModules
internal import QuartzCore

/// Masks its content with a layer tree built from the mask element.
///
/// The mask element stays out of the window, so its labels never draw themselves; the mask holds
/// bitmaps of them instead. Changes inside the mask element call `invalidateMask(containing:)`, and
/// the host rebuilds the mask once in its next layout pass.
final class NitroMaskedView: FlippedView {
  /// Mask element root view to the masked view that uses it.
  private static let hostsByMaskRoot = NSMapTable<NSView, NitroMaskedView>.weakToWeakObjects()

  private var maskView: NSView?

  deinit {
    if let maskView {
      Self.hostsByMaskRoot.removeObject(forKey: maskView)
    }
  }

  func setMaskView(_ view: NSView?) {
    guard maskView !== view else { return }
    if let maskView {
      Self.hostsByMaskRoot.removeObject(forKey: maskView)
    }
    // The old mask element's layer may become a sublayer again, so stop using it as the mask now.
    NitroAnimationContext.performWithoutImplicitAnimations {
      ensureLayer().mask = nil
    }
    maskView = view
    if let view {
      Self.hostsByMaskRoot.setObject(self, forKey: view)
    }
    needsLayout = true
  }

  /// Schedules a mask rebuild when `view` belongs to a mask element.
  static func invalidateMask(containing view: NSView) {
    guard view.window == nil, hostsByMaskRoot.count > 0 else { return }
    var root = view
    while let superview = root.superview {
      root = superview
    }
    hostsByMaskRoot.object(forKey: root)?.needsLayout = true
  }

  override func setFrameSize(_ newSize: NSSize) {
    super.setFrameSize(newSize)
    needsLayout = true
  }

  override func layout() {
    super.layout()
    refreshMask()
  }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    needsLayout = true
  }

  override func viewDidChangeBackingProperties() {
    super.viewDidChangeBackingProperties()
    needsLayout = true
  }

  private func refreshMask() {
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
      // Not `layer.frame`: with a scale or rotation, that is the frame of the transformed box.
      let anchor = layer.anchorPoint
      layer.bounds.size = view.frame.size
      layer.position = CGPoint(
        x: view.frame.minX + anchor.x * view.frame.width,
        y: view.frame.minY + anchor.y * view.frame.height
      )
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
    updateMask(moved: childView)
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
    updateMask(moved: childView)
  }

  func removeChild(child: any HybridViewSpec) throws {
    let childView = child.view
    children.removeAll { $0 === childView }
    childView.removeFromSuperview()
    child.parentReference = nil
    updateMask()
  }

  func afterUpdate() {
    view.needsLayout = true
  }

  /// Shows the first child as the mask and the others as content, in order. Content already in place isn't added again,
  /// which would take the focus from a field inside it.
  private func updateMask(moved: NSView? = nil) {
    children.first?.removeFromSuperview()
    view.setMaskView(children.first)
    var previous: NSView?
    for child in children.dropFirst() {
      if child.superview !== view || child === moved {
        view.addSubview(child, positioned: previous == nil ? .below : .above, relativeTo: previous)
      }
      previous = child
    }
  }
}
