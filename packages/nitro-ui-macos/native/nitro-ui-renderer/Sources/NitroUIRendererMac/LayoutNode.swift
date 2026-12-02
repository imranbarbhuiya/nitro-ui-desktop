public import AppKit
public import NitroLayout

public struct LayoutNode: ~Copyable {
  public typealias MeasureFunction = (Float, NLConstraintMode, Float, NLConstraintMode) -> NLSize

  public let ref: NLNodeRef
  private let measureContext: MeasureContext?

  public init() {
    ref = NLCreate(1)
    measureContext = nil
  }

  public init(measure: @escaping MeasureFunction) {
    ref = NLCreate(1)
    let context = MeasureContext(measure: measure)
    measureContext = context
    let unmanaged = Unmanaged.passUnretained(context)
    let pointer = unmanaged.toOpaque()
    NLSetMeasureCallback(ref, pointer) { pointer, width, widthMode, height, heightMode in
      guard let pointer else { fatalError("Missing layout measurement context") }
      let unmanaged = Unmanaged<MeasureContext>.fromOpaque(pointer)
      let context = unmanaged.takeUnretainedValue()
      return context.measure(width, widthMode, height, heightMode)
    }
  }

  public func markDirty() {
    NLMarkDirty(ref)
  }

  public var contentInsets: NSEdgeInsets {
    let insets = NLGetInsets(ref)
    return NSEdgeInsets(
      top: CGFloat(insets.top),
      left: CGFloat(insets.left),
      bottom: CGFloat(insets.bottom),
      right: CGFloat(insets.right)
    )
  }

  func bindFrameOwner(_ owner: any HybridViewSpec) {
    // The view owns this node, so its address remains valid for synchronous frame callbacks.
    let unmanaged = Unmanaged.passUnretained(owner as AnyObject)
    let pointer = unmanaged.toOpaque()
    NLSetFrameCallback(ref, pointer) { pointer, x, y, width, height in
      guard let pointer else { fatalError("Missing layout frame owner") }
      let unmanaged = Unmanaged<AnyObject>.fromOpaque(pointer)
      let view = unmanaged.takeUnretainedValue() as! any HybridViewSpec
      let frame = Frame(x: Double(x), y: Double(y), width: Double(width), height: Double(height))
      do {
        try view.setFrame(frame: frame)
      } catch {
        UIErrorHandler.report(error)
      }
    }
  }

  deinit {
    withExtendedLifetime(measureContext) {
      NLDestroy(ref)
    }
  }

  private final class MeasureContext {
    let measure: MeasureFunction

    init(measure: @escaping MeasureFunction) {
      self.measure = measure
    }
  }
}
