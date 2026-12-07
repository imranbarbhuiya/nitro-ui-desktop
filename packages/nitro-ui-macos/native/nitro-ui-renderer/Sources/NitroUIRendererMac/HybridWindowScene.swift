internal import AppKit
internal import NitroModules

final class HybridWindowScene: HybridWindowSceneSpec {
  let scene: MacWindowScene

  var windows: [any HybridWindowSpec] {
    scene.managedWindows.map { HybridWindow(window: $0) }
  }

  init(scene: MacWindowScene) {
    self.scene = scene
    // The generated base initializer is empty. Wrapping this scene cannot fail.
    try! super.init()
  }
}
