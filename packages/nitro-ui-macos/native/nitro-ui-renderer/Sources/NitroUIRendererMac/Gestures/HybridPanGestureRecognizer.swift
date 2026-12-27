internal import AppKit
internal import Foundation
internal import NitroModules

private final class PanActionTarget: NSObject {
  let onTrigger: () -> Void

  init(onTrigger: @escaping () -> Void) {
    self.onTrigger = onTrigger
  }

  @objc func handlePan(_ recognizer: NitroPanGestureRecognizer) {
    onTrigger()
  }
}

final class NitroPanGestureRecognizer: NSGestureRecognizer, NitroShouldBeginRecognizer, NitroPointerTrackingRecognizer {
  var minimumNumberOfTouches: Int = 1
  var maximumNumberOfTouches: Int = Int.max
  var shouldBegin: (() -> Bool)?

  private(set) var pointerWindowPoint: NSPoint?
  private var startWindowPoint: NSPoint?
  private var currentWindowPoint: NSPoint?
  private var previousWindowPoint: NSPoint?
  private var previousTimestamp: TimeInterval?
  private var velocityWindowPointsPerSecond: CGPoint = .zero
  private var trackingPan = false

  private static var dragClaim = GestureEventClaim()
  /// Movement before the pan begins, like UIKit's pan hysteresis. It stays below the tap's
  /// 12 pt tolerance, so a click that wobbles a little still reaches a tappable child.
  private static let beginDistance: CGFloat = 10

  override func mouseDown(with event: NSEvent) {
    pointerWindowPoint = event.locationInWindow
    guard isEnabled, let view = self.view else {
      state = .failed
      return
    }
    guard minimumNumberOfTouches <= 1, maximumNumberOfTouches >= 1 else {
      state = .failed
      return
    }
    guard let localPoint = NitroViewGeometry.convertWindowPoint(event.locationInWindow, to: view),
          view.bounds.contains(localPoint) else {
      state = .failed
      return
    }
    startWindowPoint = event.locationInWindow
    currentWindowPoint = event.locationInWindow
    previousWindowPoint = event.locationInWindow
    previousTimestamp = event.timestamp
    velocityWindowPointsPerSecond = .zero
    trackingPan = true
    state = .possible
  }

  override func mouseDragged(with event: NSEvent) {
    guard trackingPan, isEnabled else { return }
    let location = event.locationInWindow
    pointerWindowPoint = location
    if let prev = previousWindowPoint, let prevTime = previousTimestamp {
      let dt = event.timestamp - prevTime
      if dt > 0.0001 {
        velocityWindowPointsPerSecond = CGPoint(
          x: (location.x - prev.x) / CGFloat(dt),
          y: (location.y - prev.y) / CGFloat(dt)
        )
      }
    }
    previousWindowPoint = location
    previousTimestamp = event.timestamp
    currentWindowPoint = location

    if state == .possible {
      guard let start = startWindowPoint,
            hypot(location.x - start.x, location.y - start.y) >= Self.beginDistance else {
        return
      }
      // AppKit sends the drag to the deepest view's recognizers first, so the deepest pan that
      // agrees to begin claims it, unless their relation lets both begin. Translation and velocity are valid inside `shouldBegin`.
      if !Self.dragClaim.allows(self, for: event) {
        trackingPan = false
        state = .failed
        return
      }
      if let shouldBegin, !shouldBegin() {
        trackingPan = false
        state = .failed
        return
      }
      Self.dragClaim.add(self, for: event)
      state = .began
    } else if state == .began || state == .changed {
      state = .changed
    }
  }

  override func mouseUp(with event: NSEvent) {
    guard trackingPan else { return }
    trackingPan = false
    currentWindowPoint = event.locationInWindow
    pointerWindowPoint = event.locationInWindow
    if state == .began || state == .changed {
      state = .ended
    } else {
      state = .failed
    }
  }

  override func reset() {
    super.reset()
    startWindowPoint = nil
    currentWindowPoint = nil
    previousWindowPoint = nil
    previousTimestamp = nil
    velocityWindowPointsPerSecond = .zero
    trackingPan = false
  }

  func nitroTranslation(in parentView: NSView) -> CGPoint {
    guard let start = startWindowPoint, let current = currentWindowPoint else {
      return .zero
    }
    if let startLocal = NitroViewGeometry.convertWindowPoint(start, to: parentView),
       let currentLocal = NitroViewGeometry.convertWindowPoint(current, to: parentView) {
      return CGPoint(x: currentLocal.x - startLocal.x, y: currentLocal.y - startLocal.y)
    }
    // Fallback when parentView is not in a window: window coords have +Y up, Nitro uses +Y down.
    return CGPoint(x: current.x - start.x, y: -(current.y - start.y))
  }

  func nitroVelocity(in parentView: NSView) -> CGPoint {
    // Convert window-space velocity vector (+Y up) into parentView space (+Y down if flipped).
    let vx = velocityWindowPointsPerSecond.x
    let vy = velocityWindowPointsPerSecond.y
    if let start = startWindowPoint,
       let p0 = NitroViewGeometry.convertWindowPoint(start, to: parentView),
       let p1 = NitroViewGeometry.convertWindowPoint(NSPoint(x: start.x + vx, y: start.y + vy), to: parentView) {
      return CGPoint(x: p1.x - p0.x, y: p1.y - p0.y)
    }
    return CGPoint(x: vx, y: -vy)
  }
}

final class HybridPanGestureRecognizer: HybridPanGestureRecognizerSpec, HybridGestureRecognizer, RelatedGestureRecognizer {
  let gestureRecognizer = NitroPanGestureRecognizer()
  private var actionTarget: PanActionTarget?
  weak var owner: (any HybridViewSpec)?
  var gestureRecognizerShouldBegin: (any Callback<(any HybridPanGestureRecognizerSpec, any HybridViewSpec), Bool>)?
  var shouldRecognizeSimultaneouslyWith: (any Callback<(any HybridPanGestureRecognizerSpec, any HybridGestureRecognizerSpec), Bool>)?
  var shouldRequireFailureOf: (any Callback<(any HybridPanGestureRecognizerSpec, any HybridGestureRecognizerSpec), Bool>)?
  var shouldBeRequiredToFailBy: (any Callback<(any HybridPanGestureRecognizerSpec, any HybridGestureRecognizerSpec), Bool>)?
  var spec: any HybridPanGestureRecognizerSpec { self }
  private lazy var relationDelegate = GestureRelationDelegate(self)
  var onPan: (any Callback<(any HybridPanGestureRecognizerSpec, any HybridViewSpec), Void>)?

  override init() throws {
    try super.init()
    let target = PanActionTarget { [weak self] in
      self?.handlePan()
    }
    actionTarget = target
    installShouldBegin { recognizer, view in
      try recognizer.gestureRecognizerShouldBegin?.callSync((recognizer, view)) ?? true
    }
    gestureRecognizer.delegate = relationDelegate
    gestureRecognizer.target = target
    gestureRecognizer.action = #selector(PanActionTarget.handlePan(_:))
  }

  func dispose() {
    gestureRecognizer.shouldBegin = nil
    gestureRecognizerShouldBegin = nil
    shouldRecognizeSimultaneouslyWith = nil
    shouldRequireFailureOf = nil
    shouldBeRequiredToFailBy = nil
    onPan = nil
    actionTarget = nil
    disposeGestureRecognizer()
  }

  var maximumNumberOfTouches: Double {
    get { Double(gestureRecognizer.maximumNumberOfTouches) }
    set {
      do {
        gestureRecognizer.maximumNumberOfTouches = try gestureCount(newValue, atLeast: 0, name: "maximumNumberOfTouches")
      } catch {
        UIErrorHandler.report(error)
      }
    }
  }

  var minimumNumberOfTouches: Double {
    get { Double(gestureRecognizer.minimumNumberOfTouches) }
    set {
      do {
        gestureRecognizer.minimumNumberOfTouches = try gestureCount(newValue, atLeast: 0, name: "minimumNumberOfTouches")
      } catch {
        UIErrorHandler.report(error)
      }
    }
  }

  func translation(inParent: any HybridViewSpec) throws -> Point {
    let delta = gestureRecognizer.nitroTranslation(in: inParent.view)
    return Point(x: Double(delta.x), y: Double(delta.y))
  }

  func velocity(inParent: any HybridViewSpec) throws -> Point {
    let vel = gestureRecognizer.nitroVelocity(in: inParent.view)
    return Point(x: Double(vel.x), y: Double(vel.y))
  }

  private func handlePan() {
    guard let owner else { return }
    do {
      try onPan?.callSync((self, owner))
    } catch {
      UIErrorHandler.report(error)
    }
  }
}
