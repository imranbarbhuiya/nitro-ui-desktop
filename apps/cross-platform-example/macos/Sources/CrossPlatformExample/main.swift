import AppKit
import Foundation
import NitroUIApp

@MainActor
private func allSubviews(in view: NSView) -> [NSView] {
  [view] + view.subviews.flatMap { allSubviews(in: $0) }
}

@MainActor
private func captureWindowPNG(of window: NSWindow, to path: String) -> Bool {
  guard let frameView = window.contentView?.superview ?? window.contentView else { return false }
  frameView.layoutSubtreeIfNeeded()
  window.displayIfNeeded()
  let bounds = frameView.bounds
  guard bounds.width > 0, bounds.height > 0,
        let rep = frameView.bitmapImageRepForCachingDisplay(in: bounds) else {
    return false
  }
  frameView.cacheDisplay(in: bounds, to: rep)
  guard let pngData = rep.representation(using: .png, properties: [:]) else { return false }
  do {
    try pngData.write(to: URL(fileURLWithPath: path))
    return true
  } catch {
    fputs("SELF_TEST_CAPTURE_ERROR: \(error)\n", stderr)
    return false
  }
}

@MainActor
final class AppDelegate: NitroUIAppDelegate {
  override var windowTitle: String { "CrossPlatformExample" }
  override var defaultContentSize: CGSize { CGSize(width: 960, height: 640) }

  override func registerAppModules() {
    nitroUIRegisterAppModules()
  }

  override func mountRoot() {
    super.mountRoot()
    window?.minSize = NSSize(width: 680, height: 460)
  }

  override func applicationDidFinishLaunching(_ notification: Notification) {
    let isSelfTest = ProcessInfo.processInfo.environment["NITRO_MACOS_SELF_TEST"] == "1"
    #if DEBUG
      registerDevLoader()
    #endif
    super.applicationDidFinishLaunching(notification)
    if isSelfTest {
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
        self?.finishSelfTest()
      }
    } else if Self.isTestRun == false {
      NSApp.activate(ignoringOtherApps: true)
    }
  }

  override func applicationWillTerminate(_ notification: Notification) {
    NSApp.dockTile.badgeLabel = nil
    super.applicationWillTerminate(notification)
  }

  private func finishSelfTest() {
    #if DEBUG
      let configName = "debug"
    #else
      let configName = "release"
    #endif

    guard let window, let contentView = window.contentView else {
      fputs("SELF_TEST_FAILED: missing main window\n", stderr)
      fflush(stderr)
      exit(1)
    }

    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()
    let size = contentView.bounds.size
    let views = allSubviews(in: contentView)
    let sidebarRows = views.compactMap { $0 as? NSOutlineView }.first?.numberOfRows ?? 0
    let showsOverview = views.contains { $0.accessibilityValue() as? String == "Shared NitroUI App" }
    guard size.width > 0, size.height > 0, sidebarRows == 4, showsOverview else {
      fputs(
        "SELF_TEST_FAILED: width=\(size.width) height=\(size.height) sidebarRows=\(sidebarRows) overview=\(showsOverview)\n",
        stderr
      )
      fflush(stderr)
      exit(1)
    }

    if let captureDir = ProcessInfo.processInfo.environment["NITRO_MACOS_CAPTURE_DIR"], !captureDir.isEmpty {
      try? FileManager.default.createDirectory(atPath: captureDir, withIntermediateDirectories: true)
      let outputPath = "\(captureDir)/macos-\(configName).png"
      if captureWindowPNG(of: window, to: outputPath) {
        print("SELF_TEST_CAPTURE path=\(outputPath)")
      } else {
        fputs("SELF_TEST_FAILED: could not capture \(outputPath)\n", stderr)
        fflush(stderr)
        exit(1)
      }
    }

    print("SELF_TEST_OK config=\(configName) width=\(Int(size.width)) height=\(Int(size.height)) sidebarRows=\(sidebarRows)")
    fflush(stdout)
    NSApp.dockTile.badgeLabel = nil
    exit(0)
  }
}

@main
struct CrossPlatformExampleMain {
  @MainActor
  static func main() {
    let app = NSApplication.shared
    let isSelfTest = ProcessInfo.processInfo.environment["NITRO_MACOS_SELF_TEST"] == "1"
    app.setActivationPolicy(isSelfTest || NitroUIAppDelegate.isTestRun ? .accessory : .regular)
    let delegate = AppDelegate()
    app.delegate = delegate
    withExtendedLifetime(delegate) {
      app.run()
    }
  }
}
