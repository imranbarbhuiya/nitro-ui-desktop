internal import AppKit
internal import Foundation
internal import NitroModules
internal import QuartzCore

extension AnimationCurve {
  func toCAMediaTimingFunctionName() -> CAMediaTimingFunctionName {
    switch self {
    case .linear: return .linear
    case .easein: return .easeIn
    case .easeout: return .easeOut
    case .easeinout: return .easeInEaseOut
    }
  }
}

private struct AnimationTargetKey: Hashable {
  let layerID: ObjectIdentifier
  let keyPath: String
}

fileprivate final class ActiveLayerAnimation {
  weak var animator: HybridAnimator?
  weak var layer: CALayer?
  let layerID: ObjectIdentifier
  let keyPath: String
  let animationKey: String
  let fromValue: Any?
  let toValue: Any?
  /// Set for a center-pivoted transform. `syncModel` then takes a `NitroCenteredTransform.matrix`.
  let pivot: NitroTransformPivot?
  let syncModel: (Any?) -> Void
  var pausedPresentationValue: Any?

  init(
    animator: HybridAnimator,
    layer: CALayer,
    keyPath: String,
    animationKey: String,
    fromValue: Any?,
    toValue: Any?,
    pivot: NitroTransformPivot?,
    syncModel: @escaping (Any?) -> Void
  ) {
    self.animator = animator
    self.layer = layer
    self.layerID = ObjectIdentifier(layer)
    self.keyPath = keyPath
    self.animationKey = animationKey
    self.fromValue = fromValue
    self.toValue = toValue
    self.pivot = pivot
    self.syncModel = syncModel
  }

  var targetKey: AnimationTargetKey {
    AnimationTargetKey(layerID: layerID, keyPath: keyPath)
  }

  /// The value on screen now, for `syncModel`.
  func presentedModelValue() -> Any? {
    let presentation = layer?.presentation()
    guard let pivot else {
      return presentation?.value(forKeyPath: keyPath) ?? pausedPresentationValue ?? fromValue
    }
    if let presentation, let centered = NitroCenteredTransform(anchoredPresentation: presentation) {
      return NSValue(caTransform3D: centered.matrix)
    }
    let shown = presentation.map { NSValue(caTransform3D: $0.transform) } ?? pausedPresentationValue ?? fromValue
    return (shown as? NSValue).map {
      let centered = NitroCenteredTransform(layerTransform: $0.caTransform3DValue, size: pivot.fromSize)
      return NSValue(caTransform3D: centered.matrix)
    }
  }
}

/// Tracks the currently owning animation per `(CALayer, keyPath)` on the main thread so
/// interrupting animations start from the exact on-screen value and supersede cleanly.
enum NitroAnimationRegistry {
  nonisolated(unsafe) private static var activeByTarget: [AnimationTargetKey: ActiveLayerAnimation] = [:]

  static var activeCount: Int {
    pruneDeallocated()
    return activeByTarget.count
  }

  static var hasAnyActiveAnimations: Bool {
    !activeByTarget.isEmpty
  }

  fileprivate static func activeEntry(for layer: CALayer, keyPath: String) -> ActiveLayerAnimation? {
    guard !activeByTarget.isEmpty else { return nil }
    let key = AnimationTargetKey(layerID: ObjectIdentifier(layer), keyPath: keyPath)
    guard let entry = activeByTarget[key] else { return nil }
    if entry.layer == nil || entry.animator == nil {
      activeByTarget.removeValue(forKey: key)
      return nil
    }
    return entry
  }

  static func hasActiveAnimation(on layer: CALayer, keyPath: String) -> Bool {
    return activeEntry(for: layer, keyPath: keyPath) != nil
  }

  fileprivate static func register(_ entry: ActiveLayerAnimation) {
    let key = entry.targetKey
    if let existing = activeByTarget[key], existing !== entry {
      if let layer = existing.layer {
        layer.removeAnimation(forKey: existing.animationKey)
      }
      existing.animator?.detachSupersededEntry(existing)
    }
    activeByTarget[key] = entry
  }

  fileprivate static func unregister(_ entry: ActiveLayerAnimation) {
    let key = entry.targetKey
    if let current = activeByTarget[key], current === entry {
      activeByTarget.removeValue(forKey: key)
    }
    // A layer freed mid-animation never reports `animationDidStop`, so drop its entry here.
    // Otherwise `hasAnyActiveAnimations` stays true and every view keeps re-applying transforms.
    pruneDeallocated()
  }

  /// Ends the animation of `keyPath`, if any, which leaves the layer at its model value.
  static func finishAnimation(on layer: CALayer, keyPath: String) {
    guard let existing = activeEntry(for: layer, keyPath: keyPath) else { return }
    layer.removeAnimation(forKey: existing.animationKey)
    unregister(existing)
    existing.animator?.detachSupersededEntry(existing)
  }

  static func currentPresentedValue(
    for layer: CALayer,
    keyPath: String,
    fallback: () -> Any?
  ) -> Any? {
    if let existing = activeEntry(for: layer, keyPath: keyPath) {
      if let presentation = layer.presentation() {
        return presentedValue(of: presentation, in: layer, keyPath: keyPath)
      }
      if let paused = existing.pausedPresentationValue {
        return paused
      }
      return existing.fromValue ?? fallback()
    }
    if let keys = layer.animationKeys(), !keys.isEmpty, let presentation = layer.presentation() {
      return presentedValue(of: presentation, in: layer, keyPath: keyPath)
    }
    return fallback()
  }

  static func presentedValue(of presentation: CALayer, in layer: CALayer, keyPath: String) -> Any? {
    guard keyPath == "transform" else { return presentation.value(forKeyPath: keyPath) }
    return NSValue(caTransform3D: NitroCenteredTransform.layerTransform(of: presentation, in: layer))
  }

  private static func pruneDeallocated() {
    guard activeByTarget.values.contains(where: { $0.layer == nil || $0.animator == nil }) else { return }
    activeByTarget = activeByTarget.filter { _, entry in
      entry.layer != nil && entry.animator != nil
    }
  }
}

private struct RecordedLayerAnimation {
  weak var layer: CALayer?
  let keyPath: String
  let fromValue: Any?
  let pivot: NitroTransformPivot?
  let readToValue: () -> Any?
  let syncModel: (Any?) -> Void
}

private final class NitroAnimationDelegate: NSObject, CAAnimationDelegate {
  private weak var animator: HybridAnimator?
  private let token: UInt64
  private weak var entry: ActiveLayerAnimation?

  init(animator: HybridAnimator, token: UInt64, entry: ActiveLayerAnimation) {
    self.animator = animator
    self.token = token
    self.entry = entry
    super.init()
  }

  func animationDidStop(_ anim: CAAnimation, finished flag: Bool) {
    guard let entry else { return }
    animator?.handleAnimationDidStop(token: token, entry: entry)
  }
}

enum NitroAnimatorTiming {
  case curve(duration: Double, curve: AnimationCurve)
  case spring(duration: Double, dampingRatio: Double)

  var requestedDuration: Double {
    switch self {
    case .curve(let duration, _): return duration
    case .spring(let duration, _): return duration
    }
  }

  /// The spring `UIViewPropertyAnimator(duration:dampingRatio:)` uses. UIKit clamps the damping ratio to 1 and chooses
  /// the frequency so that the spring settles to within about 0.1% at `duration`.
  struct Spring {
    let duration: Double
    let dampingRatio: Double
    let frequency: Double

    init(duration: Double, dampingRatio: Double) {
      self.duration = max(0.001, duration)
      // Below this, UIKit's rule breaks down: it gives a frequency of 0 at 0.001.
      self.dampingRatio = min(1.0, max(0.002, dampingRatio))
      let ratio = self.dampingRatio
      frequency = ratio < 1
        ? log(1000 * ratio / (1 - ratio * ratio).squareRoot()) / (ratio * self.duration)
        : 9.233413 / self.duration
    }

    /// How far a `CASpringAnimation` without initial velocity is at `time`. It goes past 1 when the spring overshoots.
    func progress(at time: Double) -> Double {
      let decay = dampingRatio * frequency
      guard dampingRatio < 1 else {
        return 1 - exp(-decay * time) * (1 + decay * time)
      }
      let oscillation = frequency * (1 - dampingRatio * dampingRatio).squareRoot()
      return 1 - exp(-decay * time)
        * (cos(oscillation * time) + decay / oscillation * sin(oscillation * time))
    }
  }

  /// Where to put keyframes so that the straight lines between them stay within about a tenth of a point of the motion.
  /// Very bouncy springs on large views stop at 600 keyframes and stay within 1% of it.
  ///
  /// - Parameters:
  ///   - turnAndScale: Radians turned plus factors scaled by.
  ///   - reach: How far a point of the view goes for each of those, in points.
  ///   - distance: How far the view moves besides, in points.
  /// - Returns: How far the animation is at each keyframe, and when each is shown. Without times they are spaced evenly,
  ///   and the timing function of the curve paces them.
  func keyframes(
    turnAndScale: Double,
    reach: Double,
    distance: Double
  ) -> (progress: [Double], keyTimes: [Double]?) {
    // A line over a step h misses a curve by up to h²/8 of its second derivative.
    let stepsPerRootPoint = 1 / (8 * 0.1).squareRoot()
    switch self {
    case .curve:
      let steps = turnAndScale * reach.squareRoot() * stepsPerRootPoint
      let count = Int(min(120, max(4, steps.rounded(.up))))
      return ((0 ... count).map { Double($0) / Double(count) }, nil)
    case .spring(let duration, let dampingRatio):
      let spring = Spring(duration: duration, dampingRatio: dampingRatio)
      // The motion fades out, so the keyframes get further apart. Half its decay would do for a bouncy spring; near a
      // damping ratio of 1 it fades more slowly than its exponent says.
      let decay = spring.dampingRatio * spring.frequency * 0.35
      let covered = 1 - exp(-decay * spring.duration)
      let travel = turnAndScale * reach + distance
      let steps = travel.squareRoot() * stepsPerRootPoint * spring.frequency / decay * covered
      let count = Int(min(600, max(8, steps.rounded(.up))))
      let times = (0 ... count).map { index -> Double in
        index == count ? spring.duration : -log(1 - covered * Double(index) / Double(count)) / decay
      }
      return (times.map(spring.progress(at:)), times.map { $0 / spring.duration })
    }
  }
}

final class HybridAnimator: HybridAnimatorSpec, NitroAnimationSession {
  nonisolated(unsafe) private static var nextAnimatorID: UInt64 = 1

  private let animatorID: UInt64
  private let timing: NitroAnimatorTiming
  private var animationsBlock: (any Callback<(), Void>)?
  private var recorded: [RecordedLayerAnimation] = []
  private var recordedIndex: [AnimationTargetKey: Int] = [:]
  private var activeEntries: [ActiveLayerAnimation] = []
  private var pendingStartWorkItem: DispatchWorkItem?
  private var isStarted = false
  private var isPaused = false
  private var isStopped = false
  private var runToken: UInt64 = 0
  private var elapsedBeforeCurrentRun: CFTimeInterval = 0
  private var currentRunStartTime: CFTimeInterval = 0

  init(timing: NitroAnimatorTiming, animations: any Callback<(), Void>) throws {
    self.animatorID = Self.nextAnimatorID
    Self.nextAnimatorID &+= 1
    self.timing = timing
    self.animationsBlock = animations
    try super.init()
  }

  deinit {
    pendingStartWorkItem?.cancel()
    let entries = activeEntries
    guard !entries.isEmpty else { return }
    // A paused animator holds its layers with fill-forward animations; release them with it.
    let releaseHolds = isPaused
    let cleanup = {
      CATransaction.begin()
      CATransaction.setDisableActions(true)
      for entry in entries {
        if releaseHolds {
          entry.layer?.removeAnimation(forKey: entry.animationKey)
        }
        NitroAnimationRegistry.unregister(entry)
      }
      CATransaction.commit()
    }
    // JS may finalize the animator off the main thread; layers and the registry are main-only.
    if Thread.isMainThread {
      cleanup()
    } else {
      DispatchQueue.main.async(execute: cleanup)
    }
  }

  func currentPresentedValue(
    for layer: CALayer,
    keyPath: String,
    fallback: () -> Any?
  ) -> Any? {
    // If this same (layer, keyPath) was already recorded earlier in this block,
    // keep the original starting presentation value.
    if let index = recordedIndex[AnimationTargetKey(layerID: ObjectIdentifier(layer), keyPath: keyPath)] {
      return recorded[index].fromValue
    }
    return NitroAnimationRegistry.currentPresentedValue(for: layer, keyPath: keyPath, fallback: fallback)
  }

  func hasRecordedChange(layer: CALayer, keyPath: String) -> Bool {
    recordedIndex[AnimationTargetKey(layerID: ObjectIdentifier(layer), keyPath: keyPath)] != nil
  }

  func recordLayerChange(
    layer: CALayer,
    keyPath: String,
    fromValue: Any?,
    pivot: NitroTransformPivot?,
    readToValue: @escaping () -> Any?,
    syncModel: @escaping (Any?) -> Void
  ) {
    // Coalesce multiple updates to the same (layer, keyPath) inside one animations block,
    // keeping the original fromValue and the latest readToValue/syncModel. A pivot keeps each change, because the way
    // a view turns and scales depends on them.
    let key = AnimationTargetKey(layerID: ObjectIdentifier(layer), keyPath: keyPath)
    if let existingIndex = recordedIndex[key] {
      let original = recorded[existingIndex]
      var pivot = pivot
      if let originalPivot = original.pivot {
        pivot?.follow(originalPivot)
      }
      recorded[existingIndex] = RecordedLayerAnimation(
        layer: layer,
        keyPath: keyPath,
        fromValue: original.fromValue,
        pivot: pivot,
        readToValue: readToValue,
        syncModel: syncModel
      )
      return
    }
    recordedIndex[key] = recorded.count
    recorded.append(
      RecordedLayerAnimation(
        layer: layer,
        keyPath: keyPath,
        fromValue: fromValue,
        pivot: pivot,
        readToValue: readToValue,
        syncModel: syncModel
      )
    )
  }

  func startAnimation(afterDelay: Double?) throws {
    guard !isStopped else { return }

    if isPaused {
      resumePausedAnimations()
      return
    }

    guard !isStarted else { return }

    if let delay = afterDelay, delay > 0 {
      guard delay.isFinite else {
        throw RuntimeError("Animation delay must be a finite number.")
      }
      pendingStartWorkItem?.cancel()
      // The work item keeps the animator alive until it runs or is stopped, so JS may drop a
      // delayed animator before it starts.
      let item = DispatchWorkItem { [self] in
        pendingStartWorkItem = nil
        executeAndStart()
      }
      pendingStartWorkItem = item
      DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: item)
      return
    }

    executeAndStart()
  }

  func pauseAnimation() throws {
    guard isStarted, !isPaused, !isStopped else { return }
    isPaused = true
    let now = CACurrentMediaTime()
    elapsedBeforeCurrentRun += max(0, now - currentRunStartTime)
    runToken &+= 1

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    var surviving: [ActiveLayerAnimation] = []
    for entry in activeEntries {
      guard let layer = entry.layer else {
        NitroAnimationRegistry.unregister(entry)
        continue
      }
      let presentation = layer.presentation()
      let frozenValue = presentation.flatMap {
        NitroAnimationRegistry.presentedValue(of: $0, in: layer, keyPath: entry.keyPath)
      } ?? entry.fromValue
      entry.pausedPresentationValue = frozenValue
      // Hold ONLY this keyPath at its exact paused presentation value without touching `layer.speed`,
      // so other animators on the same layer continue running undisturbed.
      func makeHold(keyPath: String, values: [Any?]) -> CAPropertyAnimation {
        let hold = CABasicAnimation(keyPath: keyPath)
        hold.fromValue = values.first ?? nil
        hold.toValue = values.last ?? nil
        hold.duration = 0.001
        return hold
      }
      let hold: CAAnimation
      if entry.pivot != nil, let centered = presentation.flatMap(NitroCenteredTransform.init(anchoredPresentation:)) {
        hold = Self.makeCenteredAnimation([centered], makeAnimation: makeHold)
      } else {
        hold = makeHold(keyPath: entry.keyPath, values: [frozenValue])
      }
      hold.fillMode = .both
      hold.isRemovedOnCompletion = false
      hold.delegate = nil
      layer.add(hold, forKey: entry.animationKey)
      surviving.append(entry)
    }
    activeEntries = surviving
    CATransaction.commit()
  }

  func stopAnimation(withoutFinishing: Bool?) throws {
    pendingStartWorkItem?.cancel()
    pendingStartWorkItem = nil
    guard !isStopped else { return }
    isStopped = true
    isPaused = false
    runToken &+= 1
    let stopInPlace = withoutFinishing ?? false

    let entries = activeEntries
    activeEntries.removeAll()
    clearRecorded()
    animationsBlock = nil

    // Snapshot presentation values BEFORE removing any animations so related keyPaths
    // (e.g. position, bounds, transform) sample the same frame.
    let sampledValues: [(entry: ActiveLayerAnimation, value: Any?)] = entries.map { entry in
      guard stopInPlace, entry.layer != nil else {
        return (entry, nil)
      }
      return (entry, entry.presentedModelValue())
    }

    // Apply position/bounds before transform so the transform pivots about the center of the frozen bounds.
    let ordered = sampledValues.sorted { lhs, rhs in
      Self.syncPriority(for: lhs.entry.keyPath) < Self.syncPriority(for: rhs.entry.keyPath)
    }

    NitroAnimationContext.performApplyingModel {
      for pair in ordered {
        if stopInPlace, let value = pair.value {
          pair.entry.syncModel(value)
        }
        if let layer = pair.entry.layer {
          layer.removeAnimation(forKey: pair.entry.animationKey)
        }
        NitroAnimationRegistry.unregister(pair.entry)
      }
    }
  }

  private static func syncPriority(for keyPath: String) -> Int {
    switch keyPath {
    case "position": return 0
    case "bounds": return 1
    case "transform": return 2
    default: return 3
    }
  }

  private func resumePausedAnimations() {
    isPaused = false
    runToken &+= 1
    let token = runToken
    let now = CACurrentMediaTime()
    currentRunStartTime = now

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    var stillActive: [ActiveLayerAnimation] = []
    for entry in activeEntries {
      guard let layer = entry.layer else {
        NitroAnimationRegistry.unregister(entry)
        continue
      }
      entry.pausedPresentationValue = nil
      let resumed = makeAnimation(for: entry)
      if elapsedBeforeCurrentRun >= resumed.duration {
        layer.removeAnimation(forKey: entry.animationKey)
        NitroAnimationRegistry.unregister(entry)
        continue
      }
      let layerNow = layer.convertTime(now, from: nil)
      resumed.speed = 1
      resumed.timeOffset = 0
      resumed.beginTime = layerNow - elapsedBeforeCurrentRun
      resumed.fillMode = .backwards
      resumed.isRemovedOnCompletion = true
      resumed.delegate = NitroAnimationDelegate(animator: self, token: token, entry: entry)
      layer.add(resumed, forKey: entry.animationKey)
      stillActive.append(entry)
    }
    activeEntries = stillActive
    CATransaction.commit()
  }

  private func executeAndStart() {
    // Releases a scheduled start that `startAnimation()` overtook.
    pendingStartWorkItem?.cancel()
    pendingStartWorkItem = nil
    guard !isStopped, !isStarted, let animationsBlock else { return }
    isStarted = true
    self.animationsBlock = nil
    clearRecorded()

    let previousSession = NitroAnimationContext.activeSession
    NitroAnimationContext.activeSession = self
    do {
      defer {
        NitroAnimationContext.activeSession = previousSession
      }
      try animationsBlock.callSync()
    } catch {
      UIErrorHandler.report(error)
    }

    guard !recorded.isEmpty else { return }

    let items = recorded
    clearRecorded()

    let duration = timing.requestedDuration
    runToken &+= 1
    let token = runToken
    elapsedBeforeCurrentRun = 0
    currentRunStartTime = CACurrentMediaTime()

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    for item in items {
      guard let layer = item.layer else { continue }
      let toValue = item.readToValue()
      let animationKey = "nitro.anim.\(animatorID).\(item.keyPath)"

      if duration <= 0 {
        NitroAnimationRegistry.finishAnimation(on: layer, keyPath: item.keyPath)
        continue
      }

      let entry = ActiveLayerAnimation(
        animator: self,
        layer: layer,
        keyPath: item.keyPath,
        animationKey: animationKey,
        fromValue: item.fromValue,
        toValue: toValue,
        pivot: item.pivot,
        syncModel: item.syncModel
      )
      NitroAnimationRegistry.register(entry)
      let animation = makeAnimation(for: entry)
      animation.isRemovedOnCompletion = true
      animation.delegate = NitroAnimationDelegate(animator: self, token: token, entry: entry)
      layer.add(animation, forKey: animationKey)
      activeEntries.append(entry)
    }
    CATransaction.commit()
  }

  private func clearRecorded() {
    recorded.removeAll()
    recordedIndex.removeAll()
  }

  fileprivate func detachSupersededEntry(_ superseded: ActiveLayerAnimation) {
    activeEntries.removeAll { $0 === superseded || $0.layer == nil }
  }

  fileprivate func handleAnimationDidStop(token: UInt64, entry: ActiveLayerAnimation) {
    guard token == runToken, !isPaused else { return }
    NitroAnimationRegistry.unregister(entry)
    activeEntries.removeAll { $0 === entry || $0.layer == nil }
  }

  private func makeAnimation(for entry: ActiveLayerAnimation) -> CAAnimation {
    guard let pivot = entry.pivot,
          let from = (entry.fromValue as? NSValue)?.caTransform3DValue,
          let keyframes = pivot.keyframes(from: from, timing: timing) else {
      return makeAnimation(keyPath: entry.keyPath, fromValue: entry.fromValue, toValue: entry.toValue)
    }
    let keyTimes = keyframes.keyTimes.map { $0.map { NSNumber(value: $0) } }
    let timing = timing
    return Self.makeCenteredAnimation(keyframes.transforms) { keyPath, values in
      let animation = CAKeyframeAnimation(keyPath: keyPath)
      animation.values = values.compactMap { $0 }
      // A value that stays the same has only a start and an end.
      if values.count == keyTimes?.count {
        animation.keyTimes = keyTimes
      }
      switch timing {
      case .curve(let duration, let curve):
        animation.duration = max(0, duration)
        // Paces the whole animation, not each keyframe.
        animation.timingFunction = CAMediaTimingFunction(name: curve.toCAMediaTimingFunctionName())
      case .spring(let duration, _):
        animation.duration = max(0.001, duration)
      }
      return animation
    }
  }

  /// Animates through `transforms` with the layer anchored at its center.
  ///
  /// UIKit adds animations of the differences to the end value instead. That can't be used here: `presentation()` and
  /// the window server multiply additive transforms in opposite orders, on iOS too, and this renderer reads
  /// `presentation()` for taps, frames and interrupted animations.
  private static func makeCenteredAnimation(
    _ transforms: [NitroCenteredTransform],
    makeAnimation: (_ keyPath: String, _ values: [Any?]) -> CAPropertyAnimation
  ) -> CAAnimation {
    let anchor = NSValue(point: CGPoint(x: 0.5, y: 0.5))
    var centers = transforms.map(\.center)
    if let first = centers.first, centers.allSatisfy({ $0 == first }) {
      centers = [first, first]
    }
    let animations = [
      makeAnimation("anchorPoint", [anchor, anchor]),
      makeAnimation("transform", transforms.map { NSValue(caTransform3D: $0.anchoredLayerTransform) }),
      makeAnimation(NitroCenteredTransform.centerKey, centers.map { NSValue(point: $0) }),
    ]
    for animation in animations {
      // Holds the last value for as long as the group does.
      animation.fillMode = .both
    }
    let group = CAAnimationGroup()
    group.animations = animations
    group.duration = animations[0].duration
    return group
  }

  private func makeAnimation(
    keyPath: String,
    fromValue: Any?,
    toValue: Any?
  ) -> CAPropertyAnimation {
    switch timing {
    case .curve(let duration, let curve):
      let animation = CABasicAnimation(keyPath: keyPath)
      animation.fromValue = fromValue
      animation.toValue = toValue
      animation.duration = max(0, duration)
      animation.timingFunction = CAMediaTimingFunction(name: curve.toCAMediaTimingFunctionName())
      return animation

    case .spring(let duration, let dampingRatio):
      let animation = CASpringAnimation(keyPath: keyPath)
      animation.fromValue = fromValue
      animation.toValue = toValue
      let spring = NitroAnimatorTiming.Spring(duration: duration, dampingRatio: dampingRatio)
      animation.mass = 1.0
      animation.stiffness = CGFloat(spring.frequency * spring.frequency)
      animation.damping = CGFloat(2.0 * spring.dampingRatio * spring.frequency)
      animation.initialVelocity = 0
      animation.duration = spring.duration
      return animation
    }
  }
}
