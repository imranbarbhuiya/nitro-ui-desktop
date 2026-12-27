public import AppKit

/// The scene of the app's main window: its state and the URLs the app is asked to open.
public final class MacWindowScene {
  public let title: String
  public let defaultContentSize: CGSize
  /// URLs the app received before this scene existed.
  public let initialURLs: [String]
  internal var managedWindows: [NSWindow] = [] {
    didSet { updateActivationState() }
  }
  internal private(set) var activationState: SceneActivationState
  internal var onOpenURL: ((String) -> Void)?
  internal var onActivationStateChanged: ((SceneActivationState) -> Void)?
  private var observers: [any NSObjectProtocol] = []
  private var isDetached = false

  public init(
    title: String = "NitroUI",
    defaultContentSize: CGSize = CGSize(width: 640, height: 480),
    initialURLs: [String] = []
  ) {
    self.title = title
    self.defaultContentSize = defaultContentSize
    self.initialURLs = initialURLs
    // The window isn't on screen while JavaScript creates it.
    activationState = .foregroundInactive
    let names = [
      NSApplication.didBecomeActiveNotification,
      NSApplication.didResignActiveNotification,
      NSApplication.didHideNotification,
      NSApplication.didUnhideNotification,
      NSWindow.didMiniaturizeNotification,
      NSWindow.didDeminiaturizeNotification,
    ]
    observers = names.map { name in
      NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) { [weak self] _ in
        self?.updateActivationState()
      }
    }
  }

  deinit {
    for observer in observers {
      NotificationCenter.default.removeObserver(observer)
    }
  }

  public func clearManagedWindows() {
    managedWindows.removeAll()
  }

  /// Passes on a URL the app was asked to open while this scene exists.
  public func receiveURL(_ url: String) {
    onOpenURL?(url)
  }

  /// Reports the scene as gone. It has no windows afterwards and sends nothing more to JavaScript.
  public func detach() {
    isDetached = true
    setActivationState(.unattached)
    onOpenURL = nil
    onActivationStateChanged = nil
    managedWindows.removeAll()
  }

  /// `foregroundActive` while the app is frontmost, `foregroundInactive` while another app is, and `background` while
  /// the app is hidden or none of the scene's windows is open.
  internal func updateActivationState() {
    guard !isDetached else { return }
    MainActor.assumeIsolated {
      let next: SceneActivationState
      if NSApplication.shared.isHidden || managedWindows.allSatisfy(\.isMiniaturized) {
        next = .background
      } else {
        next = NSApplication.shared.isActive ? .foregroundActive : .foregroundInactive
      }
      // iOS always passes through `foregroundInactive` on the way back.
      if activationState == .background && next == .foregroundActive {
        setActivationState(.foregroundInactive)
      }
      setActivationState(next)
    }
  }

  private func setActivationState(_ state: SceneActivationState) {
    guard state != activationState else { return }
    activationState = state
    onActivationStateChanged?(state)
  }
}

public protocol WindowScene {
  var scene: MacWindowScene { get }
}
