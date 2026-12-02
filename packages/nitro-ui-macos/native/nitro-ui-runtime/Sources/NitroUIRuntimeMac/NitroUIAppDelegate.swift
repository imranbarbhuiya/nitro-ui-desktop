public import AppKit
public import Foundation
public import NitroUIRenderer

/// Runs the app's JavaScript in a native AppKit host and manages its main window.
@MainActor
open class NitroUIAppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, @MainActor RuntimeReloadableAppDelegate {
  private lazy var runtime = JSRuntime()
  public private(set) var window: NSWindow?
  private var activeScene: MacWindowScene?

  open var windowTitle: String {
    Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String
      ?? Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String
      ?? "NitroUI"
  }

  open var defaultContentSize: CGSize {
    CGSize(width: 640, height: 480)
  }

  open func applicationDidFinishLaunching(_ notification: Notification) {
    setupMainMenu()
    runJavaScript()
    mountRoot()
  }

  open func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
    return false
  }

  open func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
    if !flag {
      reopenMainWindow()
    }
    return true
  }

  open func reopenMainWindow() {
    if let window {
      window.makeKeyAndOrderFront(nil)
      NSApp.activate(ignoringOtherApps: true)
    } else {
      mountRoot()
    }
  }

  public func reloadRuntime() {
    // JavaScript calls this, so the old runtime is replaced after the call returns.
    DispatchQueue.main.async {
      self.window?.close()
      self.window = nil
      self.activeScene = nil
      self.runtime = JSRuntime()
      self.runJavaScript()
      self.mountRoot()
    }
  }

  open func resolveBundleURL() -> URL {
    #if DEBUG
      let name = "main"
      let ext = "js"
    #else
      let name = "main"
      let ext = "hbc"
    #endif
    if let resourceURL = Bundle.main.url(forResource: name, withExtension: ext) {
      return resourceURL
    }
    return Bundle.main.bundleURL.appendingPathComponent("\(name).\(ext)")
  }

  open func mountRoot() {
    let scene = MacWindowScene(title: windowTitle, defaultContentSize: defaultContentSize)
    activeScene = scene
    do {
      let window = try RegisterRootCallback.onSceneCreated(scene)
      window.delegate = self
      self.window = window
      window.makeKeyAndOrderFront(nil)
    } catch {
      fatalError("Could not mount NitroUI: \(error)")
    }
  }

  private func runJavaScript() {
    let url = resolveBundleURL()
    do {
      _ = try runtime.runJavaScript(fromFileURL: url, sourceURL: url)
    } catch {
      fatalError("Could not start NitroUI: \(error)")
    }
  }

  @objc private func handleReopenMenuItem(_ sender: Any?) {
    reopenMainWindow()
  }

  private func setupMainMenu() {
    let mainMenu = NSMenu()
    let appName = windowTitle

    let appMenuItem = NSMenuItem()
    let appMenu = NSMenu(title: appName)
    let quitItem = NSMenuItem(
      title: "Quit \(appName)",
      action: #selector(NSApplication.terminate(_:)),
      keyEquivalent: "q"
    )
    appMenu.addItem(quitItem)
    appMenuItem.submenu = appMenu
    mainMenu.addItem(appMenuItem)

    let windowMenuItem = NSMenuItem()
    let windowMenu = NSMenu(title: "Window")
    let reopenItem = NSMenuItem(
      title: "Show Window",
      action: #selector(handleReopenMenuItem(_:)),
      keyEquivalent: "n"
    )
    reopenItem.target = self
    windowMenu.addItem(reopenItem)
    windowMenu.addItem(
      NSMenuItem(
        title: "Close",
        action: #selector(NSWindow.performClose(_:)),
        keyEquivalent: "w"
      )
    )
    windowMenu.addItem(
      NSMenuItem(
        title: "Minimize",
        action: #selector(NSWindow.performMiniaturize(_:)),
        keyEquivalent: "m"
      )
    )
    windowMenuItem.submenu = windowMenu
    mainMenu.addItem(windowMenuItem)

    NSApp.mainMenu = mainMenu
    NSApp.windowsMenu = windowMenu
  }
}
