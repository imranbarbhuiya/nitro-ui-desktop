public import AppKit
public import Foundation
public import NitroUIRenderer

@objc private protocol NitroEditUndoActions {
  func undo(_ sender: Any?)
  func redo(_ sender: Any?)
}

/// Runs the app's JavaScript in a native AppKit host and manages its main window.
@MainActor
open class NitroUIAppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, @MainActor RuntimeReloadableAppDelegate, @MainActor NitroDesktopHostDelegate {
  public static var devLoader: (any DevLoader)?
  private var runtime: JSRuntime?
  public var activeRuntime: JSRuntime? { runtime }
  public private(set) var window: NSWindow?
  private var activeScene: MacWindowScene?
  public var shouldTerminateAfterLastWindowClosedHandler: (() -> Bool)?
  public var shouldTerminateHandler: (() -> Bool)?
  public var dockMenuProvider: (() -> NSMenu?)?
  public var openURLsHandler: (([URL]) -> Void)?
  public var beforeReloadHandler: (() -> Void)?

  open var windowTitle: String {
    Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String
      ?? Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String
      ?? "NitroUI"
  }

  open var defaultContentSize: CGSize {
    CGSize(width: 640, height: 480)
  }

  /// Override in an app subclass to register app-level Nitro modules before JS evaluates.
  open func registerAppModules() {}

  open func applicationDidFinishLaunching(_ notification: Notification) {
    setupMainMenu()
    if let devLoader = Self.devLoader {
      startWithDevLoader(devLoader)
    } else {
      runtime = JSRuntime()
      registerAppModules()
      runJavaScript()
      mountRoot()
    }
  }

  open func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
    if let handler = shouldTerminateAfterLastWindowClosedHandler {
      return handler()
    }
    return false
  }

  open func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    if let handler = shouldTerminateHandler {
      return handler() ? .terminateNow : .terminateCancel
    }
    return .terminateNow
  }

  open func applicationWillTerminate(_ notification: Notification) {
    autoreleasepool {
      beforeReloadHandler?()
      RegisterRootCallback.clear()
      if let existingWindow = window {
        Self.devLoader?.unbind(from: existingWindow)
        NitroWindowTeardown.teardown(existingWindow)
      }
      window = nil
      activeScene?.clearManagedWindows()
      activeScene = nil
      Self.devLoader?.beforeReload()
      runtime = nil
    }
  }

  open func applicationDockMenu(_ sender: NSApplication) -> NSMenu? {
    return dockMenuProvider?()
  }

  open func application(_ application: NSApplication, open urls: [URL]) {
    openURLsHandler?(urls)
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
      if NSApp.activationPolicy() == .regular {
        NSApp.activate(ignoringOtherApps: true)
      }
    } else if Self.devLoader == nil || runtime != nil {
      mountRoot()
    }
  }

  public func reloadRuntime() {
    // JavaScript calls this, so the old runtime is replaced after the call returns.
    DispatchQueue.main.async {
      autoreleasepool {
        self.beforeReloadHandler?()
        RegisterRootCallback.clear()
        if let existingWindow = self.window {
          Self.devLoader?.unbind(from: existingWindow)
          NitroWindowTeardown.teardown(existingWindow)
        }
        self.window = nil
        self.activeScene?.clearManagedWindows()
        self.activeScene = nil
        Self.devLoader?.beforeReload()
        self.runtime = nil
      }
      if let devLoader = Self.devLoader {
        self.startWithDevLoader(devLoader)
      } else {
        self.runtime = JSRuntime()
        self.registerAppModules()
        self.runJavaScript()
        self.mountRoot()
      }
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
    if let existingWindow = window {
      Self.devLoader?.unbind(from: existingWindow)
      NitroWindowTeardown.teardown(existingWindow)
      window = nil
    }
    activeScene?.clearManagedWindows()

    let scene = MacWindowScene(title: windowTitle, defaultContentSize: defaultContentSize)
    activeScene = scene
    do {
      let window = try RegisterRootCallback.onSceneCreated(scene)
      window.delegate = self
      self.window = window
      Self.devLoader?.bind(to: window)
      window.makeKeyAndOrderFront(nil)
    } catch {
      fatalError("Could not mount NitroUI: \(error)")
    }
  }

  private func startWithDevLoader(_ devLoader: any DevLoader) {
    devLoader.showLauncher(
      registerAppModules: { [weak self] in
        self?.registerAppModules()
      },
      onAppLoaded: { [weak self] newRuntime in
        guard let self else { return }
        self.runtime = newRuntime
        self.mountRoot()
      }
    )
  }

  private func runJavaScript() {
    guard let runtime else {
      fatalError("JSRuntime was not initialized before running JavaScript.")
    }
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

    let editMenuItem = NSMenuItem()
    let editMenu = NSMenu(title: "Edit")
    editMenu.addItem(NSMenuItem(title: "Undo", action: #selector(NitroEditUndoActions.undo(_:)), keyEquivalent: "z"))
    editMenu.addItem(NSMenuItem(title: "Redo", action: #selector(NitroEditUndoActions.redo(_:)), keyEquivalent: "Z"))
    editMenu.addItem(.separator())
    editMenu.addItem(NSMenuItem(title: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x"))
    editMenu.addItem(NSMenuItem(title: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c"))
    editMenu.addItem(NSMenuItem(title: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v"))
    editMenu.addItem(NSMenuItem(title: "Delete", action: #selector(NSText.delete(_:)), keyEquivalent: ""))
    editMenu.addItem(NSMenuItem(title: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a"))
    editMenuItem.submenu = editMenu
    mainMenu.addItem(editMenuItem)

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
