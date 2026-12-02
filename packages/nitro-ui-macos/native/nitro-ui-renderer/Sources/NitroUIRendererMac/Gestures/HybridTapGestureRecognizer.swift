internal import AppKit
internal import NitroModules

private final class ClickActionTarget: NSObject {
  let onTrigger: () -> Void

  init(onTrigger: @escaping () -> Void) {
    self.onTrigger = onTrigger
  }

  @objc func handleClick(_ recognizer: NSClickGestureRecognizer) {
    onTrigger()
  }
}

final class HybridTapGestureRecognizer: HybridTapGestureRecognizerSpec, HybridGestureRecognizer {
  let gestureRecognizer = NSClickGestureRecognizer()
  private lazy var recognitionDelegate = GestureRecognizerDelegate(self) { recognizer, view in
    try recognizer.gestureRecognizerShouldBegin?.callSync((recognizer, view)) ?? true
  }
  private var actionTarget: ClickActionTarget?
  weak var owner: (any HybridViewSpec)?
  var gestureRecognizerShouldBegin: (any Callback<(any HybridTapGestureRecognizerSpec, any HybridViewSpec), Bool>)?
  var onTap: (any Callback<(any HybridTapGestureRecognizerSpec, any HybridViewSpec), Void>)?
  var numberOfTouchesRequired: Double = 1

  override init() throws {
    try super.init()
    let target = ClickActionTarget { [weak self] in
      self?.handleClick()
    }
    actionTarget = target
    gestureRecognizer.buttonMask = 0x1
    gestureRecognizer.delegate = recognitionDelegate
    gestureRecognizer.target = target
    gestureRecognizer.action = #selector(ClickActionTarget.handleClick(_:))
  }

  func dispose() {
    gestureRecognizerShouldBegin = nil
    onTap = nil
    actionTarget = nil
    disposeGestureRecognizer()
  }

  var numberOfTapsRequired: Double {
    get { Double(gestureRecognizer.numberOfClicksRequired) }
    set { gestureRecognizer.numberOfClicksRequired = max(1, Int(newValue)) }
  }

  private func handleClick() {
    guard let owner else { return }
    do {
      try onTap?.callSync((self, owner))
    } catch {
      UIErrorHandler.report(error)
    }
  }
}
