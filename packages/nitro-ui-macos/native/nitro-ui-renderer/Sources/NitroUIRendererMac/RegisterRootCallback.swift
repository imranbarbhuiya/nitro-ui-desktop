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
}
