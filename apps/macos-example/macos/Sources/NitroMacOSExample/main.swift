import AppKit
import Foundation
import NitroUIApp

@MainActor
final class ExampleAppDelegate: NitroUIAppDelegate {
  private var selfTestRunner: SelfTestRunner?

  override var windowTitle: String { "NitroUI macOS Example" }
  override var defaultContentSize: CGSize { CGSize(width: 720, height: 540) }

  override func registerAppModules() {
    nitroUIRegisterAppModules()
  }

  override func applicationDidFinishLaunching(_ notification: Notification) {
    let isSelfTest = ProcessInfo.processInfo.environment["NITRO_MACOS_SELF_TEST"] == "1"
    #if DEBUG
      if isSelfTest == false, ProcessInfo.processInfo.arguments.contains("-NitroUIDevServerURL")
        || ProcessInfo.processInfo.environment["NITRO_DEV_SERVER_URL"] != nil
      {
        registerDevLoader()
      }
    #endif
    super.applicationDidFinishLaunching(notification)
    if isSelfTest {
      let runner = SelfTestRunner(delegate: self)
      selfTestRunner = runner
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
        runner.start()
      }
    } else if Self.isTestRun == false {
      NSApp.activate(ignoringOtherApps: true)
    }
  }
}

@main
struct NitroMacOSExampleMain {
  @MainActor
  static func main() {
    let app = NSApplication.shared
    let isSelfTest = ProcessInfo.processInfo.environment["NITRO_MACOS_SELF_TEST"] == "1"
    app.setActivationPolicy(isSelfTest || NitroUIAppDelegate.isTestRun ? .accessory : .regular)
    let delegate = ExampleAppDelegate()
    app.delegate = delegate
    withExtendedLifetime(delegate) {
      app.run()
    }
  }
}
