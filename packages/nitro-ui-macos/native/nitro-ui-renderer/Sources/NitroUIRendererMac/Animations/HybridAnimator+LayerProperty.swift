internal import AppKit
internal import QuartzCore

/// A layer property's value, as Core Animation boxes it.
protocol LayerPropertyValue {
  var animationValue: NSValue { get }
  init?(animationValue: Any?)
}

extension CGFloat: LayerPropertyValue {
  var animationValue: NSValue { NSNumber(value: Double(self)) }

  init?(animationValue: Any?) {
    guard let number = animationValue as? NSNumber else { return nil }
    self.init(number.doubleValue)
  }
}

extension CGPoint: LayerPropertyValue {
  var animationValue: NSValue { NSValue(point: self) }

  init?(animationValue: Any?) {
    guard let point = (animationValue as? NSValue)?.pointValue else { return nil }
    self = point
  }
}

extension CGSize: LayerPropertyValue {
  var animationValue: NSValue { NSValue(size: self) }

  init?(animationValue: Any?) {
    guard let size = (animationValue as? NSValue)?.sizeValue else { return nil }
    self = size
  }
}

extension CGRect: LayerPropertyValue {
  var animationValue: NSValue { NSValue(rect: self) }

  init?(animationValue: Any?) {
    guard let rect = (animationValue as? NSValue)?.rectValue else { return nil }
    self = rect
  }
}

extension HybridAnimator {
  /// The value of `property` on screen now, for `recordChange`. Read it before the change.
  func presentedValue<Layer: CALayer, Value: LayerPropertyValue>(
    of property: KeyPath<Layer, Value>,
    _ keyPath: String,
    on layer: Layer
  ) -> Any? {
    currentPresentedValue(for: layer, keyPath: keyPath, fallback: { layer[keyPath: property].animationValue })
  }

  /// Records the change of `property` from `fromValue` to the model value it has now. `didSync` runs when the
  /// animation stops where it is, after the layer took the value on screen.
  func recordChange<Layer: CALayer, Value: LayerPropertyValue>(
    of property: ReferenceWritableKeyPath<Layer, Value>,
    _ keyPath: String,
    on layer: Layer,
    fromValue: Any?,
    didSync: ((Value) -> Void)? = nil
  ) {
    let target = layer[keyPath: property]
    recordLayerChange(
      layer: layer,
      keyPath: keyPath,
      fromValue: fromValue,
      readToValue: { [weak layer] in (layer?[keyPath: property] ?? target).animationValue },
      syncModel: { [weak layer] value in
        guard let value = Value(animationValue: value) else { return }
        layer?[keyPath: property] = value
        didSync?(value)
      }
    )
  }
}
