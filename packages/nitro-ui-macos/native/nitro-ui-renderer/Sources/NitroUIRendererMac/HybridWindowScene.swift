public import AppKit
internal import Foundation
internal import NitroModules

final class HybridWindowScene: HybridWindowSceneSpec {
  let scene: MacWindowScene
  private let urlListeners = Listeners<String>()
  private let activationListeners = Listeners<SceneActivationState>()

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
    scene.onOpenURL = { url in self.urlListeners.emit(url) }
    scene.onActivationStateChanged = { state in self.activationListeners.emit(state) }
  }

  func addOnOpenURLListener(listener: any Callback<String, Void>) throws -> ListenerSubscription {
    return urlListeners.add(listener)
  }

  func addOnActivationStateChangedListener(
    listener: any Callback<SceneActivationState, Void>
  ) throws -> ListenerSubscription {
    return activationListeners.add(listener)
  }

  func dispose() {
    urlListeners.removeAll()
    activationListeners.removeAll()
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
