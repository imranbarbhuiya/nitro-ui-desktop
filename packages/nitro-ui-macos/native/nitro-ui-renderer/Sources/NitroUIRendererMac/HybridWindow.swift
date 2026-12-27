internal import AppKit
internal import NitroModules

final class HybridWindow: HybridWindowSpec {
  let window: NSWindow

  var screen: any HybridScreenSpec {
    return HybridScreen(screen: window.screen ?? NSScreen.main ?? NSScreen.screens.first)
  }

  init(window: NSWindow) {
    self.window = window
    // The generated base initializer is empty. Wrapping this NSWindow cannot fail.
    try! super.init()
  }

  convenience init(
    scene: any HybridWindowSceneSpec,
    rootViewController: any HybridViewControllerSpec
  ) throws {
    let macScene = scene.scene
    let contentSize = macScene.defaultContentSize
    let window = NitroWindow(
      contentRect: NSRect(origin: .zero, size: contentSize),
      styleMask: [.titled, .closable, .miniaturizable, .resizable],
      backing: .buffered,
      defer: false
    )
    window.title = macScene.title
    window.isReleasedWhenClosed = false
    window.minSize = NSSize(width: 240, height: 180)
    // Size the root view before attaching so AppKit does not collapse the window to zero.
    let vc = rootViewController.viewController
    vc.view.frame = NSRect(origin: .zero, size: contentSize)
    window.contentViewController = vc
    window.setContentSize(contentSize)
    window.center()
    window.scene = macScene
    macScene.managedWindows.append(window)
    self.init(window: window)
  }

  func makeKeyAndVisible() throws {
    window.makeKeyAndOrderFront(nil)
  }

  func showSplashScreen(resourceName: String) throws {
    guard let nitroWindow = window as? NitroWindow else {
      throw RuntimeError("Splash screens require a window created by NitroUI.")
    }
    try nitroWindow.showSplashScreen(resourceName: resourceName)
  }

  func hideSplashScreen() throws {
    guard let nitroWindow = window as? NitroWindow else { return }
    nitroWindow.hideSplashScreen()
  }

  func addOnClosedListener(listener: any Callback<(), Void>) throws -> ListenerSubscription {
    guard let nitroWindow = window as? NitroWindow else {
      throw RuntimeError("Closed listeners require a window created by NitroUI.")
    }
    return nitroWindow.addOnClosedListener {
      do {
        try listener.callSync()
      } catch {
        UIErrorHandler.report(error)
      }
    }
  }

  func dispose() {
    (window as? NitroWindow)?.hideSplashScreen()
  }
}
