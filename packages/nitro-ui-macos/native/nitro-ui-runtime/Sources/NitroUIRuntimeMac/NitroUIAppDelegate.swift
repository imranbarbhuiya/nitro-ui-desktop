public import AppKit
public import Foundation
public import NitroUIRenderer

@objc private protocol NitroEditUndoActions {
  func undo(_ sender: Any?)
  func redo(_ sender: Any?)
}

/// Runs the app's JavaScript in a native AppKit host and manages its main window.
@MainActor
open class NitroUIAppDelegate: NSObject, NSApplicationDelegate, @MainActor RuntimeReloadableAppDelegate, @MainActor NitroDesktopHostDelegate {
  public static var devLoader: (any DevLoader)?
  /// Whether this launch is a harness test run: `nitro-ui-macos test` launches the Debug app with `-NitroUITestRun YES`.
  /// A test run should stay in the background, so `main.swift` uses the `.accessory` activation policy and skips
  /// `NSApp.activate` for it. Always `false` in Release builds.
  public static let isTestRun: Bool = {
    #if DEBUG
      let launchArguments = UserDefaults.standard.volatileDomain(forName: UserDefaults.argumentDomain)
      return launchArguments["NitroUITestRun"] as? String == "YES"
    #else
      return false
    #endif
  }()
  private var runtime: JSRuntime?
  public var activeRuntime: JSRuntime? { runtime }
  public private(set) var window: NSWindow?
  private var activeScene: MacWindowScene?
  public var shouldTerminateAfterLastWindowClosedHandler: (() -> Bool)?
  public var shouldTerminateHandler: (() -> Bool)?
  public var dockMenuProvider: (() -> NSMenu?)?
  /// Receives URLs and files the app is asked to open. URLs that arrive before it is set, such as the ones
  /// that launched the app, are kept and delivered as soon as it is set.
  public var openURLsHandler: (([URL]) -> Void)? {
    didSet { deliverPendingOpenURLs() }
  }
  public var beforeReloadHandler: (() -> Void)?
  private var pendingOpenURLs: [URL] = []
  /// URLs opened before JavaScript created the window, for its scene's `initialURLs`.
  private var pendingSceneURLs: [URL] = []
  /// URLs opened before a handler is set are kept up to this count, oldest dropped first.
  private static let maxPendingOpenURLs = 64
  /// Set while the app loads or reloads, so closing the old window or the dev launcher does not quit the app.
  private var isReloading = false
  /// The main window's frame and full-screen state, kept across a reload.
  private var windowStateToRestore: (frame: NSRect, isFullScreen: Bool)?
  /// The main window's frame before it entered full screen, which is the frame a reload restores.
  private var frameBeforeFullScreen: NSRect?
  private var fullScreenObserver: NSObjectProtocol?
  private var memoryPressureSource: (any DispatchSourceMemoryPressure)?

  open var windowTitle: String {
    Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String
      ?? Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String
      ?? "NitroUI"
  }

  open var defaultContentSize: CGSize {
    CGSize(width: 640, height: 480)
  }

  /// The native code the app's JavaScript can use. The default has NitroUI's modules and what `registerAppModules()`
  /// registers. Override it to add a module: `super.runtimeModules + [.camera]`.
  open var runtimeModules: [RuntimeModule] {
    return .app + [RuntimeModule { [weak self] in
      MainActor.assumeIsolated { self?.registerAppModules() }
    }]
  }

  /// Override in an app subclass to register app-level Nitro modules before JS evaluates.
  /// App modules that are not registered here or listed in `runtimeModules` are missing when the JavaScript bundle runs.
  open func registerAppModules() {}

  open func applicationDidFinishLaunching(_ notification: Notification) {
    setupMainMenu()
    watchMemoryPressure()
    startRuntime()
  }

  /// Lets Hermes free memory when the system runs low, like the iOS host does on a memory warning.
  open func handleMemoryPressure() {
    if let devLoader = Self.devLoader {
      devLoader.handleMemoryPressure()
    } else {
      runtime?.handleMemoryPressure()
    }
  }

  private func watchMemoryPressure() {
    let source = DispatchSource.makeMemoryPressureSource(eventMask: [.warning, .critical], queue: .main)
    source.setEventHandler { [weak self] in
      MainActor.assumeIsolated {
        self?.handleMemoryPressure()
      }
    }
    source.resume()
    memoryPressureSource = source
  }

  open func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool {
    true
  }

  open func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
    if isReloading {
      return false
    }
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
    tearDownRuntime()
  }

  open func applicationDockMenu(_ sender: NSApplication) -> NSMenu? {
    return dockMenuProvider?()
  }

  open func application(_ application: NSApplication, open urls: [URL]) {
    pendingOpenURLs.append(contentsOf: urls)
    if pendingOpenURLs.count > Self.maxPendingOpenURLs {
      pendingOpenURLs.removeFirst(pendingOpenURLs.count - Self.maxPendingOpenURLs)
    }
    deliverPendingOpenURLs()
    if let activeScene {
      for url in urls {
        activeScene.receiveURL(url.absoluteString)
      }
    } else {
      pendingSceneURLs = (pendingSceneURLs + urls).suffix(Self.maxPendingOpenURLs)
    }
  }

  /// Receives universal links, which AppKit delivers as a browsing activity, both at launch and while the app runs.
  open func application(
    _ application: NSApplication,
    continue userActivity: NSUserActivity,
    restorationHandler: @escaping ([any NSUserActivityRestoring]) -> Void
  ) -> Bool {
    guard userActivity.activityType == NSUserActivityTypeBrowsingWeb, let url = userActivity.webpageURL else {
      return false
    }
    self.application(application, open: [url])
    return true
  }

  private func deliverPendingOpenURLs() {
    guard let openURLsHandler, !pendingOpenURLs.isEmpty else { return }
    let urls = pendingOpenURLs
    pendingOpenURLs.removeAll()
    openURLsHandler(urls)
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
        if #available(macOS 14.0, *) {
          NSApp.activate()
        } else {
          NSApp.activate(ignoringOtherApps: true)
        }
      }
    } else if Self.devLoader == nil || runtime != nil {
      mountRoot()
    }
  }

  public func reloadRuntime() {
    // JavaScript calls this, so the old runtime is replaced after the call returns.
    DispatchQueue.main.async {
      self.isReloading = true
      if let window = self.window {
        let isFullScreen = window.styleMask.contains(.fullScreen)
        let frame = isFullScreen ? self.frameBeforeFullScreen ?? window.frame : window.frame
        self.windowStateToRestore = (frame, isFullScreen)
      }
      self.tearDownRuntime()
      self.startRuntime()
    }
  }

  private func startRuntime() {
    if let devLoader = Self.devLoader {
      startWithDevLoader(devLoader)
    } else {
      runtime = JSRuntime(modules: runtimeModules)
      runJavaScript()
      mountRoot()
    }
  }

  private func tearDownRuntime() {
    autoreleasepool {
      beforeReloadHandler?()
      RegisterRootCallback.clear()
      closeMainWindow()
      activeScene?.detach()
      activeScene = nil
      Self.devLoader?.beforeReload()
      runtime = nil
    }
  }

  /// The Debug dev loader calls this before it loads the app, while the app may have no window open.
  public func runtimeLoadDidStart() {
    isReloading = true
  }

  /// The Debug dev loader calls this when a reload could not load the app, so the app can quit again.
  public func runtimeLoadDidFail() {
    isReloading = false
  }

  private func closeMainWindow() {
    if let fullScreenObserver {
      NotificationCenter.default.removeObserver(fullScreenObserver)
    }
    fullScreenObserver = nil
    frameBeforeFullScreen = nil
    guard let existingWindow = window else { return }
    RegisterRootCallback.onWindowDiscarded(existingWindow)
    Self.devLoader?.unbind(from: existingWindow)
    NitroWindowTeardown.teardown(existingWindow)
    window = nil
  }

  open func resolveBundleURL() -> URL {
    let name = "main"
    #if DEBUG
      let ext = "js"
    #else
      let ext = "hbc"
    #endif
    if let resourceURL = Bundle.main.url(forResource: name, withExtension: ext) {
      return resourceURL
    }
    return Bundle.main.bundleURL.appendingPathComponent("\(name).\(ext)")
  }

  open func mountRoot() {
    closeMainWindow()
    activeScene?.detach()

    let scene = MacWindowScene(
      title: windowTitle,
      defaultContentSize: defaultContentSize,
      initialURLs: pendingSceneURLs.map(\.absoluteString)
    )
    pendingSceneURLs.removeAll()
    activeScene = scene
    let window: NSWindow
    do {
      window = try RegisterRootCallback.onSceneCreated(scene)
    } catch {
      fatalError("Could not mount NitroUI: \(error)")
    }
    self.window = window
    fullScreenObserver = NotificationCenter.default.addObserver(
      forName: NSWindow.willEnterFullScreenNotification,
      object: window,
      queue: .main
    ) { [weak self, weak window] _ in
      MainActor.assumeIsolated {
        self?.frameBeforeFullScreen = window?.frame
      }
    }
    let restored = windowStateToRestore
    windowStateToRestore = nil
    if let restored {
      window.setFrame(restored.frame, display: false)
    }
    window.makeKeyAndOrderFront(nil)
    // After the window is on screen, so dev error panels attach to it and keep focus.
    Self.devLoader?.bind(to: window)
    if restored?.isFullScreen == true, !window.styleMask.contains(.fullScreen) {
      window.toggleFullScreen(nil)
    }
    isReloading = false
  }

  private func startWithDevLoader(_ devLoader: any DevLoader) {
    devLoader.showLauncher(
      modules: runtimeModules,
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
    appMenu.addItem(
      NSMenuItem(
        title: "About \(appName)",
        action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)),
        keyEquivalent: ""
      )
    )
    appMenu.addItem(.separator())
    let servicesItem = NSMenuItem(title: "Services", action: nil, keyEquivalent: "")
    let servicesMenu = NSMenu(title: "Services")
    servicesItem.submenu = servicesMenu
    appMenu.addItem(servicesItem)
    appMenu.addItem(.separator())
    appMenu.addItem(NSMenuItem(title: "Hide \(appName)", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h"))
    let hideOthersItem = NSMenuItem(
      title: "Hide Others",
      action: #selector(NSApplication.hideOtherApplications(_:)),
      keyEquivalent: "h"
    )
    hideOthersItem.keyEquivalentModifierMask = [.command, .option]
    appMenu.addItem(hideOthersItem)
    appMenu.addItem(
      NSMenuItem(title: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
    )
    appMenu.addItem(.separator())
    appMenu.addItem(NSMenuItem(title: "Quit \(appName)", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"))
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
    windowMenu.addItem(
      NSMenuItem(title: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
    )
    windowMenu.addItem(NSMenuItem(title: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: ""))
    let fullScreenItem = NSMenuItem(
      title: "Enter Full Screen",
      action: #selector(NSWindow.toggleFullScreen(_:)),
      keyEquivalent: "f"
    )
    fullScreenItem.keyEquivalentModifierMask = [.command, .control]
    windowMenu.addItem(fullScreenItem)
    windowMenu.addItem(.separator())
    let reopenItem = NSMenuItem(
      title: "Show Window",
      action: #selector(handleReopenMenuItem(_:)),
      keyEquivalent: "n"
    )
    reopenItem.target = self
    windowMenu.addItem(reopenItem)
    windowMenu.addItem(NSMenuItem(title: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w"))
    windowMenu.addItem(.separator())
    windowMenu.addItem(
      NSMenuItem(title: "Bring All to Front", action: #selector(NSApplication.arrangeInFront(_:)), keyEquivalent: "")
    )
    windowMenuItem.submenu = windowMenu
    mainMenu.addItem(windowMenuItem)

    NSApp.mainMenu = mainMenu
    NSApp.servicesMenu = servicesMenu
    NSApp.windowsMenu = windowMenu
  }
}
