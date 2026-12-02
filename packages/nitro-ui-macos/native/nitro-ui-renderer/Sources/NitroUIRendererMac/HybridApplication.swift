internal import AppKit
internal import NitroModules

final class HybridApplication: HybridApplicationSpec {
  static let supportsShadows = false

  static func createView() throws -> any HybridContainerViewSpec {
    return try HybridContainerView()
  }

  static func createTextInput(multiline: Bool) throws -> any HybridTextInputSpec {
    throw RuntimeError("TextInput is not implemented on macOS yet.")
  }

  static func registerRoot(
    onSceneCreated: any Callback<any HybridWindowSceneSpec, any HybridWindowSpec>
  ) throws {
    try RegisterRootCallback.registerRoot(onSceneCreated: onSceneCreated)
  }

  static func reloadRuntime() throws {
    guard let reloadableRuntime = NSApp?.delegate as? any RuntimeReloadableAppDelegate else {
      throw RuntimeError(
        "Failed to reload Runtime - The main `AppDelegate` does not implement `RuntimeReloadableAppDelegate`!"
      )
    }
    reloadableRuntime.reloadRuntime()
  }
}
