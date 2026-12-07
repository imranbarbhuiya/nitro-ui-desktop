internal import AppKit
internal import Darwin
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer
internal import ServiceManagement

private final class DesktopAppState {
  nonisolated(unsafe) static let shared = DesktopAppState()

  var shouldQuitHandler: (any Callback<(), Bool>)?
  var openFilesListeners: [UUID: any Callback<[String], Void>] = [:]
  var openUrlListeners: [UUID: any Callback<String, Void>] = [:]
  var secondInstanceListeners: [UUID: any Callback<[String], Void>] = [:]
  var screenListeners: [UUID: any Callback<[DisplayInfo], Void>] = [:]
  var powerListeners: [UUID: any Callback<PowerEventType, Void>] = [:]
  /// Opened files and URLs that arrived while no listener of that kind was registered.
  private var pendingOpenFiles = PendingEvents<[String]>()
  private var pendingOpenUrls = PendingEvents<String>()

  private var lockFD: Int32 = -1
  private var secondInstanceObserver: NSObjectProtocol?
  private var screenObserver: NSObjectProtocol?
  private var powerObservers: [NSObjectProtocol] = []
  private var hostHandlersInstalled = false

  private init() {
    DesktopLifecycleCoordinator.shared.addReloadHook { [weak self] in
      self?.resetForReload()
    }
  }

  /// Routes open-URL and quit events from the app delegate here; throws without a host delegate.
  func installHostHandlers(for feature: String) throws {
    let host = try DesktopLifecycleCoordinator.requireHost(for: feature)
    DesktopLifecycleCoordinator.shared.ensureInstalled()
    guard !hostHandlersInstalled else { return }
    hostHandlersInstalled = true
    host.openURLsHandler = { [weak self] urls in
      self?.handleOpenURLs(urls)
    }
    host.shouldTerminateHandler = { [weak self] in
      return self?.handleShouldTerminate() ?? true
    }
  }

  private func resetForReload() {
    shouldQuitHandler = nil
    openFilesListeners.removeAll()
    openUrlListeners.removeAll()
    secondInstanceListeners.removeAll()
    screenListeners.removeAll()
    powerListeners.removeAll()
    pendingOpenFiles.removeAll()
    pendingOpenUrls.removeAll()
    releaseSingleInstanceLock()
    removeScreenObserver()
    removePowerObservers()
  }

  func removeScreenListener(_ token: UUID) {
    screenListeners.removeValue(forKey: token)
    if screenListeners.isEmpty {
      removeScreenObserver()
    }
  }

  func removePowerListener(_ token: UUID) {
    powerListeners.removeValue(forKey: token)
    if powerListeners.isEmpty {
      removePowerObservers()
    }
  }

  private func removeScreenObserver() {
    if let screenObserver {
      NotificationCenter.default.removeObserver(screenObserver)
      self.screenObserver = nil
    }
  }

  private func removePowerObservers() {
    let wsCenter = NSWorkspace.shared.notificationCenter
    for observer in powerObservers {
      wsCenter.removeObserver(observer)
    }
    powerObservers.removeAll()
  }

  private func handleOpenURLs(_ urls: [URL]) {
    var files: [String] = []
    var nonFileURLs: [String] = []
    for url in urls {
      if url.isFileURL {
        files.append(url.path)
      } else {
        nonFileURLs.append(url.absoluteString)
      }
    }
    if !files.isEmpty {
      if openFilesListeners.isEmpty || !pendingOpenFiles.isEmpty {
        pendingOpenFiles.append(files)
      } else {
        emitOpenFiles(files)
      }
    }
    for urlString in nonFileURLs {
      if openUrlListeners.isEmpty || !pendingOpenUrls.isEmpty {
        pendingOpenUrls.append(urlString)
      } else {
        emitOpenUrl(urlString)
      }
    }
  }

  private func emitOpenFiles(_ files: [String]) {
    for listener in openFilesListeners.values {
      do { try listener.callSync(files) } catch { DesktopErrorHandler.report(error) }
    }
  }

  private func emitOpenUrl(_ url: String) {
    for listener in openUrlListeners.values {
      do { try listener.callSync(url) } catch { DesktopErrorHandler.report(error) }
    }
  }

  /// Delivers files opened before the first `onOpenFiles` listener (for example at launch),
  /// on the next main-loop turn so the listener is called after `onOpenFiles` returns.
  func flushPendingOpenFiles() {
    guard !pendingOpenFiles.isEmpty else { return }
    DispatchQueue.main.async { [weak self] in
      guard let self, !self.openFilesListeners.isEmpty else { return }
      for files in self.pendingOpenFiles.takeAll() {
        self.emitOpenFiles(files)
      }
    }
  }

  /// Delivers URLs opened before the first `onOpenUrl` listener, like `flushPendingOpenFiles`.
  func flushPendingOpenUrls() {
    guard !pendingOpenUrls.isEmpty else { return }
    DispatchQueue.main.async { [weak self] in
      guard let self, !self.openUrlListeners.isEmpty else { return }
      for url in self.pendingOpenUrls.takeAll() {
        self.emitOpenUrl(url)
      }
    }
  }

  private func handleShouldTerminate() -> Bool {
    guard let shouldQuitHandler else { return true }
    do {
      return try shouldQuitHandler.callSync()
    } catch {
      DesktopErrorHandler.report(error)
      return true
    }
  }

  func ensureScreenObserver() {
    guard screenObserver == nil else { return }
    screenObserver = NotificationCenter.default.addObserver(
      forName: NSApplication.didChangeScreenParametersNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      guard let self else { return }
      let screens = Self.currentScreens()
      for listener in self.screenListeners.values {
        do { try listener.callSync(screens) } catch { DesktopErrorHandler.report(error) }
      }
    }
  }

  func ensurePowerObservers() {
    guard powerObservers.isEmpty else { return }
    let wsCenter = NSWorkspace.shared.notificationCenter
    let pairs: [(Notification.Name, PowerEventType)] = [
      (NSWorkspace.willSleepNotification, .willsleep),
      (NSWorkspace.didWakeNotification, .didwake),
      (NSWorkspace.screensDidSleepNotification, .screensdidsleep),
      (NSWorkspace.screensDidWakeNotification, .screensdidwake),
      (NSWorkspace.sessionDidResignActiveNotification, .sessiondidresignactive),
      (NSWorkspace.sessionDidBecomeActiveNotification, .sessiondidbecomeactive),
    ]
    for (name, eventType) in pairs {
      let observer = wsCenter.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
        guard let self else { return }
        for listener in self.powerListeners.values {
          do { try listener.callSync(eventType) } catch { DesktopErrorHandler.report(error) }
        }
      }
      powerObservers.append(observer)
    }
  }

  func requestSingleInstanceLock(lockName: String) throws -> Bool {
    let sanitized = lockName.replacingOccurrences(of: "[^A-Za-z0-9._-]", with: "_", options: .regularExpression)
    guard !sanitized.isEmpty else {
      throw RuntimeError("Single-instance lockName must be non-empty.")
    }
    if lockFD >= 0 {
      return true
    }
    // The lock file lives in the per-user temporary directory and is never deleted: unlinking it
    // while another launch has it open would let two instances lock different files.
    let path = URL(fileURLWithPath: NSTemporaryDirectory())
      .appendingPathComponent("nitro-desktop-lock-\(sanitized).lock")
      .path
    let fd = open(path, O_CREAT | O_RDWR | O_CLOEXEC, 0o600)
    guard fd >= 0 else {
      throw RuntimeError("Failed to open single-instance lock file at '\(path)' (errno=\(errno)).")
    }
    let notifName = Notification.Name("com.nitro.desktop.secondInstance.\(sanitized)")
    if flock(fd, LOCK_EX | LOCK_NB) != 0 {
      close(fd)
      let payload: [String: Any] = ["args": ProcessInfo.processInfo.arguments]
      DistributedNotificationCenter.default().postNotificationName(
        notifName,
        object: nil,
        userInfo: payload,
        deliverImmediately: true
      )
      return false
    }

    lockFD = fd
    secondInstanceObserver = DistributedNotificationCenter.default().addObserver(
      forName: notifName,
      object: nil,
      queue: .main
    ) { [weak self] notification in
      guard let self else { return }
      // Any process in the login session can post this notification, so `args` is untrusted.
      let args = (notification.userInfo?["args"] as? [String]) ?? []
      for listener in self.secondInstanceListeners.values {
        do { try listener.callSync(args) } catch { DesktopErrorHandler.report(error) }
      }
    }
    return true
  }

  func releaseSingleInstanceLock() {
    if let observer = secondInstanceObserver {
      DistributedNotificationCenter.default().removeObserver(observer)
      secondInstanceObserver = nil
    }
    if lockFD >= 0 {
      flock(lockFD, LOCK_UN)
      close(lockFD)
      lockFD = -1
    }
  }

  static func currentScreens() -> [DisplayInfo] {
    let screens = NSScreen.screens
    let primaryMaxY = screens.first?.frame.maxY ?? 900
    return screens.enumerated().map { index, screen in
      let num = (screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value
      let id = num.map(String.init) ?? "display-\(index)"
      let f = screen.frame
      let vf = screen.visibleFrame
      let frame = WindowFrame(
        x: Double(f.origin.x),
        y: Double(primaryMaxY - f.origin.y - f.height),
        width: Double(f.width),
        height: Double(f.height)
      )
      let visibleFrame = WindowFrame(
        x: Double(vf.origin.x),
        y: Double(primaryMaxY - vf.origin.y - vf.height),
        width: Double(vf.width),
        height: Double(vf.height)
      )
      return DisplayInfo(
        id: id,
        name: screen.localizedName,
        frame: frame,
        visibleFrame: visibleFrame,
        scaleFactor: Double(screen.backingScaleFactor),
        isPrimary: index == 0
      )
    }
  }
}

final class HybridDesktopApp: HybridNativeDesktopAppSpec {
  static func setDockBadge(label: String) throws {
    NSApp.dockTile.badgeLabel = label.isEmpty ? nil : label
    NSApp.dockTile.display()
  }

  static func getDockBadge() throws -> String {
    return NSApp.dockTile.badgeLabel ?? ""
  }

  static func bounceDock(type: BounceType) throws -> Double {
    let requestType: NSApplication.RequestUserAttentionType =
      type == .critical ? .criticalRequest : .informationalRequest
    return Double(NSApp.requestUserAttention(requestType))
  }

  static func cancelBounceDock(requestId: Double) throws {
    guard let request = DesktopControlHelpers.integer(from: requestId) else {
      throw RuntimeError("Invalid Dock bounce request ID \(requestId).")
    }
    NSApp.cancelUserAttentionRequest(request)
  }

  static func hide() throws {
    NSApp.hide(nil)
  }

  static func show() throws {
    NSApp.unhide(nil)
  }

  static func activate() throws {
    NSApp.activate(ignoringOtherApps: true)
  }

  static func getActivationPolicy() throws -> ActivationPolicy {
    switch NSApp.activationPolicy() {
    case .regular: return .regular
    case .accessory: return .accessory
    case .prohibited: return .prohibited
    @unknown default: return .regular
    }
  }

  static func setActivationPolicy(policy: ActivationPolicy) throws -> Bool {
    let target: NSApplication.ActivationPolicy
    switch policy {
    case .regular: target = .regular
    case .accessory: target = .accessory
    case .prohibited: target = .prohibited
    }
    return NSApp.setActivationPolicy(target)
  }

  static func quit() throws {
    NSApp.terminate(nil)
  }

  static func getLaunchAtLoginStatus() throws -> LaunchAtLoginStatus {
    switch SMAppService.mainApp.status {
    case .enabled: return .enabled
    case .notRegistered: return .disabled
    case .requiresApproval: return .requiresapproval
    case .notFound: return .notfound
    @unknown default: return .unsupported
    }
  }

  static func setLaunchAtLogin(enabled: Bool) throws -> Bool {
    if enabled {
      try SMAppService.mainApp.register()
      return SMAppService.mainApp.status == .enabled || SMAppService.mainApp.status == .requiresApproval
    } else {
      try SMAppService.mainApp.unregister()
      return SMAppService.mainApp.status == .notRegistered
    }
  }

  static func requestSingleInstanceLock(lockName: String) throws -> Bool {
    DesktopLifecycleCoordinator.shared.ensureInstalled()
    return try DesktopAppState.shared.requestSingleInstanceLock(lockName: lockName)
  }

  static func releaseSingleInstanceLock() throws {
    DesktopAppState.shared.releaseSingleInstanceLock()
  }

  static func addOnSecondInstanceListener(listener: any Callback<[String], Void>) throws -> DesktopSubscription {
    DesktopLifecycleCoordinator.shared.ensureInstalled()
    let token = UUID()
    DesktopAppState.shared.secondInstanceListeners[token] = listener
    return DesktopSubscription(remove: .native {
      DesktopAppState.shared.secondInstanceListeners.removeValue(forKey: token)
    })
  }

  static func addOnOpenFilesListener(listener: any Callback<[String], Void>) throws -> DesktopSubscription {
    try DesktopAppState.shared.installHostHandlers(for: "DesktopApp.onOpenFiles")
    let token = UUID()
    DesktopAppState.shared.openFilesListeners[token] = listener
    DesktopAppState.shared.flushPendingOpenFiles()
    return DesktopSubscription(remove: .native {
      DesktopAppState.shared.openFilesListeners.removeValue(forKey: token)
    })
  }

  static func addOnOpenUrlListener(listener: any Callback<String, Void>) throws -> DesktopSubscription {
    try DesktopAppState.shared.installHostHandlers(for: "DesktopApp.onOpenUrl")
    let token = UUID()
    DesktopAppState.shared.openUrlListeners[token] = listener
    DesktopAppState.shared.flushPendingOpenUrls()
    return DesktopSubscription(remove: .native {
      DesktopAppState.shared.openUrlListeners.removeValue(forKey: token)
    })
  }

  static func setShouldQuitHandler(handler: (any Callback<(), Bool>)?) throws {
    try DesktopAppState.shared.installHostHandlers(for: "DesktopApp.setShouldQuitHandler")
    DesktopAppState.shared.shouldQuitHandler = handler
  }

  static func addRecentDocument(path: String) throws {
    let url = URL(fileURLWithPath: path)
    NSDocumentController.shared.noteNewRecentDocumentURL(url)
  }

  static func clearRecentDocuments() throws {
    NSDocumentController.shared.clearRecentDocuments(nil)
  }

  static func getPath(name: SystemPathName) throws -> String {
    let fm = FileManager.default
    switch name {
    case .home:
      return fm.homeDirectoryForCurrentUser.path
    case .desktop:
      return fm.urls(for: .desktopDirectory, in: .userDomainMask).first?.path
        ?? fm.homeDirectoryForCurrentUser.appendingPathComponent("Desktop").path
    case .documents:
      return fm.urls(for: .documentDirectory, in: .userDomainMask).first?.path
        ?? fm.homeDirectoryForCurrentUser.appendingPathComponent("Documents").path
    case .downloads:
      return fm.urls(for: .downloadsDirectory, in: .userDomainMask).first?.path
        ?? fm.homeDirectoryForCurrentUser.appendingPathComponent("Downloads").path
    case .temp:
      return URL(fileURLWithPath: NSTemporaryDirectory(), isDirectory: true).path
    case .appdata:
      return fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?.path
        ?? fm.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support").path
    case .cache:
      return fm.urls(for: .cachesDirectory, in: .userDomainMask).first?.path
        ?? fm.homeDirectoryForCurrentUser.appendingPathComponent("Library/Caches").path
    case .logs:
      return fm.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs").path
    }
  }

  static func getLocale() throws -> String {
    return Locale.current.identifier
  }

  static func getPreferredLanguages() throws -> [String] {
    return Locale.preferredLanguages
  }

  static func isReducedMotionEnabled() throws -> Bool {
    return NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
  }

  static func getAccentColor() throws -> Double {
    guard let srgb = NSColor.controlAccentColor.usingColorSpace(.sRGB) else {
      return Double(0x007affff)
    }
    var r: CGFloat = 0
    var g: CGFloat = 0
    var b: CGFloat = 0
    var a: CGFloat = 0
    srgb.getRed(&r, green: &g, blue: &b, alpha: &a)
    func byte(_ c: CGFloat) -> UInt32 {
      UInt32((min(1, max(0, c)) * 255).rounded())
    }
    let rgba = (byte(r) << 24) | (byte(g) << 16) | (byte(b) << 8) | byte(a)
    return Double(rgba)
  }

  static func getScreens() throws -> [DisplayInfo] {
    return DesktopAppState.currentScreens()
  }

  static func addOnScreensChangedListener(listener: any Callback<[DisplayInfo], Void>) throws -> DesktopSubscription {
    DesktopLifecycleCoordinator.shared.ensureInstalled()
    DesktopAppState.shared.ensureScreenObserver()
    let token = UUID()
    DesktopAppState.shared.screenListeners[token] = listener
    return DesktopSubscription(remove: .native {
      DesktopAppState.shared.removeScreenListener(token)
    })
  }

  static func addOnPowerEventListener(listener: any Callback<PowerEventType, Void>) throws -> DesktopSubscription {
    DesktopLifecycleCoordinator.shared.ensureInstalled()
    DesktopAppState.shared.ensurePowerObservers()
    let token = UUID()
    DesktopAppState.shared.powerListeners[token] = listener
    return DesktopSubscription(remove: .native {
      DesktopAppState.shared.removePowerListener(token)
    })
  }
}
