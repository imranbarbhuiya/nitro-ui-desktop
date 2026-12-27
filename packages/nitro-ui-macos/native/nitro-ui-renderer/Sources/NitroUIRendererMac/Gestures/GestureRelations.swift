internal import AppKit
internal import NitroModules

/// A gesture whose JavaScript callbacks relate it to other gestures.
protocol RelatedGestureRecognizer: HybridGestureRecognizerSpec {
  /// The spec type the callbacks receive the gesture as.
  associatedtype Spec

  var spec: Spec { get }
  var shouldRecognizeSimultaneouslyWith: (any Callback<(Spec, any HybridGestureRecognizerSpec), Bool>)? { get }
  var shouldRequireFailureOf: (any Callback<(Spec, any HybridGestureRecognizerSpec), Bool>)? { get }
  var shouldBeRequiredToFailBy: (any Callback<(Spec, any HybridGestureRecognizerSpec), Bool>)? { get }
}

/// Answers AppKit's questions about two recognizers with a gesture's JavaScript callbacks. It leaves out
/// `gestureRecognizerShouldBegin(_:)`, which the Nitro recognizers ask themselves.
final class GestureRelationDelegate: NSObject, NSGestureRecognizerDelegate {
  private enum Relation {
    case recognizeSimultaneously
    case requireFailure
    case beRequiredToFail
  }

  /// The gesture this delegate answers for, so another gesture's delegate can pass it to JavaScript.
  private weak var gesture: (any HybridGestureRecognizerSpec)?
  private let relate: (Relation, any HybridGestureRecognizerSpec) throws -> Bool

  init<G: RelatedGestureRecognizer>(_ gesture: G) {
    self.gesture = gesture
    self.relate = { [weak gesture] relation, other in
      guard let gesture else { return false }
      let callback: (any Callback<(G.Spec, any HybridGestureRecognizerSpec), Bool>)?
      switch relation {
      case .recognizeSimultaneously: callback = gesture.shouldRecognizeSimultaneouslyWith
      case .requireFailure: callback = gesture.shouldRequireFailureOf
      case .beRequiredToFail: callback = gesture.shouldBeRequiredToFailBy
      }
      return try callback?.callSync((gesture.spec, other)) ?? false
    }
  }

  func gestureRecognizer(
    _ gestureRecognizer: NSGestureRecognizer,
    shouldRecognizeSimultaneouslyWith otherGestureRecognizer: NSGestureRecognizer
  ) -> Bool {
    answer(.recognizeSimultaneously, with: otherGestureRecognizer)
  }

  func gestureRecognizer(
    _ gestureRecognizer: NSGestureRecognizer,
    shouldRequireFailureOf otherGestureRecognizer: NSGestureRecognizer
  ) -> Bool {
    answer(.requireFailure, with: otherGestureRecognizer)
  }

  func gestureRecognizer(
    _ gestureRecognizer: NSGestureRecognizer,
    shouldBeRequiredToFailBy otherGestureRecognizer: NSGestureRecognizer
  ) -> Bool {
    answer(.beRequiredToFail, with: otherGestureRecognizer)
  }

  /// AppKit's default answer, no, for a gesture JavaScript cannot refer to, such as a text field's.
  private func answer(_ relation: Relation, with recognizer: NSGestureRecognizer) -> Bool {
    guard let other = (recognizer.delegate as? GestureRelationDelegate)?.gesture else { return false }
    do {
      return try relate(relation, other)
    } catch {
      UIErrorHandler.report(error)
      return false
    }
  }

  /// Whether `recognizer` may take an event that `claimer` took first: they recognize together, or `claimer` waits
  /// for `recognizer` to fail.
  static func allows(_ recognizer: NSGestureRecognizer, afterClaimBy claimer: NSGestureRecognizer) -> Bool {
    if (recognizer as? NitroTapGestureRecognizer)?.isTapOnSameView(as: claimer) == true { return true }
    if (claimer as? NitroTapGestureRecognizer)?.leavesWaiting(recognizer) == true { return true }
    let delegate = recognizer.delegate as? GestureRelationDelegate
    let claimerDelegate = claimer.delegate as? GestureRelationDelegate
    return delegate?.answer(.recognizeSimultaneously, with: claimer) == true
      || claimerDelegate?.answer(.recognizeSimultaneously, with: recognizer) == true
      || delegate?.answer(.beRequiredToFail, with: claimer) == true
      || claimerDelegate?.answer(.requireFailure, with: recognizer) == true
  }
}

/// The recognizers that took one event. AppKit sends an event to the deepest view's recognizers first, so the deepest
/// one that agrees to begin takes it, and an ancestor's gets it only when their relation allows both.
struct GestureEventClaim {
  private weak var event: NSEvent?
  private let claimers = NSHashTable<NSGestureRecognizer>.weakObjects()

  func allows(_ recognizer: NSGestureRecognizer, for event: NSEvent) -> Bool {
    guard self.event === event else { return true }
    return claimers.allObjects.allSatisfy { claimer in
      claimer === recognizer || GestureRelationDelegate.allows(recognizer, afterClaimBy: claimer)
    }
  }

  /// Whether `recognizer` took the last claimed event, so it already recognized when another one does.
  func isClaimed(by recognizer: NSGestureRecognizer) -> Bool {
    claimers.contains(recognizer)
  }

  mutating func add(_ recognizer: NSGestureRecognizer, for event: NSEvent) {
    if self.event !== event {
      self.event = event
      claimers.removeAllObjects()
    }
    claimers.add(recognizer)
  }
}
