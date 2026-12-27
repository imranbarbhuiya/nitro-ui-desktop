public import AppKit
internal import Foundation
internal import NitroModules

final class HybridWindowScene: HybridWindowSceneSpec {
  let scene: MacWindowScene
  private var urlListeners: [UUID: any Callback<String, Void>] = [:]
  private var activationListeners: [UUID: any Callback<SceneActivationState, Void>] = [:]

  var initialURLs: [String] { scene.initialURLs }
  var activationState: SceneActivationState { scene.activationState }

  var windows: [any HybridWindowSpec] {
    scene.managedWindows.map { HybridWindow(window: $0) }
  }

  init(scene: MacWindowScene) {
    self.scene = scene
    // The generated base initializer is empty. Wrapping this scene cannot fail.
    try! super.init()
    // The scene belongs to the app delegate and outlives a garbage collection of the JavaScript object, so it holds
    // the listeners' owner.
    scene.onOpenURL = { url in self.emit(url, to: self.urlListeners) }
    scene.onActivationStateChanged = { state in self.emit(state, to: self.activationListeners) }
  }

  func addOnOpenURLListener(listener: any Callback<String, Void>) throws -> ListenerSubscription {
    let id = UUID()
    urlListeners[id] = listener
    return ListenerSubscription(remove: .native { [weak self] in
      self?.urlListeners.removeValue(forKey: id)
    })
  }

  func addOnActivationStateChangedListener(
    listener: any Callback<SceneActivationState, Void>
  ) throws -> ListenerSubscription {
    let id = UUID()
    activationListeners[id] = listener
    return ListenerSubscription(remove: .native { [weak self] in
      self?.activationListeners.removeValue(forKey: id)
    })
  }

  func dispose() {
    urlListeners.removeAll()
    activationListeners.removeAll()
  }

  private func emit<Value>(_ value: Value, to listeners: [UUID: any Callback<Value, Void>]) {
    for listener in Array(listeners.values) {
      do {
        try listener.callSync(value)
      } catch {
        UIErrorHandler.report(error)
      }
    }
  }
}

/// Test hook: the windows a NitroUI window's scene lists.
@_spi(Testing)
public enum NitroWindowSceneDiagnostics {
  @MainActor
  public static func sceneWindows(of window: NSWindow) -> [NSWindow]? {
    (window as? NitroWindow)?.scene?.managedWindows
  }
}
