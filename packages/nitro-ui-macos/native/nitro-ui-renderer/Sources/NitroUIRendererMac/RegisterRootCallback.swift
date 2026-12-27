public import AppKit
internal import NitroModules

public struct RegisterRootCallback {
  private static var onSceneCreated: (any Callback<any HybridWindowSceneSpec, any HybridWindowSpec>)? = nil

  public static var isRegistered: Bool { onSceneCreated != nil }

  public static func clear() {
    onSceneCreated = nil
  }

  internal static func registerRoot(
    onSceneCreated: any Callback<any HybridWindowSceneSpec, any HybridWindowSpec>
  ) throws {
    Self.onSceneCreated = onSceneCreated
  }

  public static func onSceneCreated(_ scene: MacWindowScene) throws -> NSWindow {
    guard let onSceneCreated = Self.onSceneCreated else {
      throw RuntimeError("No `onSceneCreated` listener was installed - was `registerRoot(..)` called?")
    }
    let hybridWindowScene = HybridWindowScene(scene: scene)
    let hybridWindow = try onSceneCreated.callSync(hybridWindowScene)
    return hybridWindow.window
  }

  /// Tells JavaScript that a window is gone for good, so its React root unmounts. Call it while the runtime can still
  /// run the root's cleanup. The user closing the main window isn't that: the Dock icon opens the same window again.
  public static func onWindowDiscarded(_ window: NSWindow) {
    (window as? NitroWindow)?.notifyClosedListeners()
  }
}
