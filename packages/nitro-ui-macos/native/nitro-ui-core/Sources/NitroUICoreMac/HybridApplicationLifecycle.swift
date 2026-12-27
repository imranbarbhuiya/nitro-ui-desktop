internal import AppKit
internal import Foundation
internal import NitroModules
internal import NitroModulesCxx
internal import NitroUIErrorReporting

/// The app's state as iOS apps see it: `active` while it is the frontmost app, `inactive` while another app is, and
/// `background` while it is hidden. A Mac app keeps running in all three.
final class HybridApplicationLifecycle: HybridApplicationLifecycleSpec {
  private var listeners: [(id: Int, callback: any Callback<ApplicationState, Void>)] = []
  private var nextListenerId = 0
  private var observers: [any NSObjectProtocol] = []
  private var lastState = ApplicationState.background
  private var isEmitting = false

  var state: ApplicationState {
    // A listener that reads the state while a change is reported sees the state it was called with.
    if isEmitting { return lastState }
    return MainActor.assumeIsolated { Self.currentState }
  }

  func addOnStateChangedListener(listener: any Callback<ApplicationState, Void>) throws -> ListenerSubscription {
    if listeners.isEmpty {
      startObserving()
    }
    let id = nextListenerId
    nextListenerId += 1
    listeners.append((id: id, callback: listener))
    return ListenerSubscription(remove: .native { [weak self] in
      self?.removeListener(id: id)
    })
  }

  // Deinit can run on Hermes' finalizer thread; NotificationCenter allows removal from any thread.
  deinit {
    stopObserving()
  }

  @MainActor
  private static var currentState: ApplicationState {
    let app = NSApplication.shared
    if app.isHidden { return .background }
    return app.isActive ? .active : .inactive
  }

  private func removeListener(id: Int) {
    guard let index = listeners.firstIndex(where: { $0.id == id }) else { return }
    listeners.remove(at: index)
    if listeners.isEmpty {
      stopObserving()
    }
  }

  private func startObserving() {
    lastState = state
    let names = [
      NSApplication.didBecomeActiveNotification,
      NSApplication.didResignActiveNotification,
      NSApplication.didHideNotification,
      NSApplication.didUnhideNotification,
    ]
    observers = names.map { name in
      NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) { [weak self] _ in
        MainActor.assumeIsolated { self?.update() }
      }
    }
  }

  private func stopObserving() {
    for observer in observers {
      NotificationCenter.default.removeObserver(observer)
    }
    observers.removeAll()
  }

  @MainActor
  private func update() {
    let next = Self.currentState
    // AppKit can activate a hidden app before it reports it as shown. iOS always passes through `inactive`.
    if lastState == .background && next == .active { emit(.inactive) }
    emit(next)
  }

  private func emit(_ state: ApplicationState) {
    guard state != lastState else { return }
    lastState = state
    isEmitting = true
    defer { isEmitting = false }
    // A listener may unsubscribe while it runs. Iterating a copy shares storage unless that happens.
    let current = listeners
    for listener in current {
      do {
        try listener.callback.callSync(state)
      } catch {
        UncaughtErrorReporter.report(.uiCallback, error)
      }
    }
  }
}
