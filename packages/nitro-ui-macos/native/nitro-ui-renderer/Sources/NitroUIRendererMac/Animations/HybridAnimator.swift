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

private struct RecordedLayerAnimation {
  weak var layer: CALayer?
  let keyPath: String
  let fromValue: Any?
  let toValue: Any?
  let applyFinal: () -> Void
}

enum NitroAnimatorTiming {
  case curve(duration: Double, curve: AnimationCurve)
  case spring(duration: Double, dampingRatio: Double)
}

final class HybridAnimator: HybridAnimatorSpec, NitroAnimationSession {
  private let timing: NitroAnimatorTiming
  private var animationsBlock: (any Callback<(), Void>)?
  private var recorded: [RecordedLayerAnimation] = []
  private var activeEntries: [(layer: CALayer, keyPath: String, animationKey: String)] = []
  private var pendingStartWorkItem: DispatchWorkItem?
  private var isStarted = false
  private var isPaused = false
  private var isStopped = false

  init(timing: NitroAnimatorTiming, animations: any Callback<(), Void>) throws {
    self.timing = timing
    self.animationsBlock = animations
    try super.init()
  }

  func recordLayerChange(
    layer: CALayer,
    keyPath: String,
    fromValue: Any?,
    toValue: Any?,
    applyFinal: @escaping () -> Void
  ) {
    // Coalesce multiple updates to the same (layer, keyPath) inside one animations block,
    // keeping the original fromValue and latest toValue/applyFinal.
    if let existingIndex = recorded.firstIndex(where: { $0.layer === layer && $0.keyPath == keyPath }) {
      let originalFrom = recorded[existingIndex].fromValue
      recorded[existingIndex] = RecordedLayerAnimation(
        layer: layer,
        keyPath: keyPath,
        fromValue: originalFrom,
        toValue: toValue,
        applyFinal: applyFinal
      )
      return
    }
    recorded.append(
      RecordedLayerAnimation(
        layer: layer,
        keyPath: keyPath,
        fromValue: fromValue,
        toValue: toValue,
        applyFinal: applyFinal
      )
    )
  }

  func startAnimation(afterDelay: Double?) throws {
    guard !isStopped else { return }

    if isPaused {
      resumePausedLayers()
      isPaused = false
      return
    }

    guard !isStarted else { return }

    if let delay = afterDelay, delay > 0 {
      guard delay.isFinite else {
        throw RuntimeError("Animation delay must be a finite number.")
      }
      pendingStartWorkItem?.cancel()
      let item = DispatchWorkItem { [weak self] in
        self?.pendingStartWorkItem = nil
        self?.executeAndStart()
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
    var seenLayers = Set<ObjectIdentifier>()
    for entry in activeEntries {
      let id = ObjectIdentifier(entry.layer)
      guard seenLayers.insert(id).inserted else { continue }
      let pausedTime = entry.layer.convertTime(CACurrentMediaTime(), from: nil)
      entry.layer.speed = 0
      entry.layer.timeOffset = pausedTime
    }
  }

  func stopAnimation(withoutFinishing: Bool?) throws {
    pendingStartWorkItem?.cancel()
    pendingStartWorkItem = nil
    guard !isStopped else { return }
    isStopped = true
    let stopInPlace = withoutFinishing ?? false

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    var resumedLayers = Set<ObjectIdentifier>()
    for entry in activeEntries {
      let layer = entry.layer
      if stopInPlace, let presentation = layer.presentation() {
        let currentValue = presentation.value(forKeyPath: entry.keyPath)
        layer.setValue(currentValue, forKeyPath: entry.keyPath)
      }
      layer.removeAnimation(forKey: entry.animationKey)
      let id = ObjectIdentifier(layer)
      if isPaused && resumedLayers.insert(id).inserted {
        layer.speed = 1
        layer.timeOffset = 0
        layer.beginTime = 0
      }
    }
    CATransaction.commit()

    isPaused = false
    activeEntries.removeAll()
    recorded.removeAll()
    animationsBlock = nil
  }

  private func resumePausedLayers() {
    var seenLayers = Set<ObjectIdentifier>()
    for entry in activeEntries {
      let id = ObjectIdentifier(entry.layer)
      guard seenLayers.insert(id).inserted else { continue }
      let pausedTime = entry.layer.timeOffset
      entry.layer.speed = 1
      entry.layer.timeOffset = 0
      entry.layer.beginTime = 0
      let timeSincePause = entry.layer.convertTime(CACurrentMediaTime(), from: nil) - pausedTime
      entry.layer.beginTime = timeSincePause
    }
  }

  private func executeAndStart() {
    guard !isStopped, !isStarted, let animationsBlock else { return }
    isStarted = true
    self.animationsBlock = nil
    recorded.removeAll()

    let previousSession = NitroAnimationContext.activeSession
    NitroAnimationContext.activeSession = self
    do {
      try animationsBlock.callSync()
    } catch {
      UIErrorHandler.report(error)
    }
    NitroAnimationContext.activeSession = previousSession

    guard !recorded.isEmpty else { return }

    let entries = recorded
    recorded.removeAll()

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    CATransaction.setCompletionBlock { [weak self] in
      guard let self, !self.isPaused else { return }
      self.activeEntries.removeAll()
    }
    for item in entries {
      guard let layer = item.layer else { continue }
      item.applyFinal()
      let animationKey = "nitro.anim.\(item.keyPath)"
      let animation = makeAnimation(for: item)
      layer.add(animation, forKey: animationKey)
      activeEntries.append((layer: layer, keyPath: item.keyPath, animationKey: animationKey))
    }
    CATransaction.commit()
  }

  private func makeAnimation(for item: RecordedLayerAnimation) -> CAAnimation {
    switch timing {
    case .curve(let duration, let curve):
      let animation = CABasicAnimation(keyPath: item.keyPath)
      animation.fromValue = item.fromValue
      animation.toValue = item.toValue
      animation.duration = max(0, duration)
      animation.timingFunction = CAMediaTimingFunction(name: curve.toCAMediaTimingFunctionName())
      animation.isRemovedOnCompletion = true
      return animation

    case .spring(let duration, let dampingRatio):
      let animation = CASpringAnimation(keyPath: item.keyPath)
      animation.fromValue = item.fromValue
      animation.toValue = item.toValue
      let clampedDuration = max(0.05, duration)
      let zeta = max(0.01, dampingRatio)
      let omega = (2 * .pi) / clampedDuration
      animation.mass = 1.0
      animation.stiffness = CGFloat(omega * omega)
      animation.damping = CGFloat(2 * zeta * omega)
      animation.initialVelocity = 0
      animation.duration = max(clampedDuration, animation.settlingDuration)
      animation.isRemovedOnCompletion = true
      return animation
    }
  }
}
