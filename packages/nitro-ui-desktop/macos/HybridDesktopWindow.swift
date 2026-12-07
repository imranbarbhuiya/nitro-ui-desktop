internal import AppKit
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer

private final class WeakNSWindowBox {
  weak var window: NSWindow?
  init(_ window: NSWindow) {
    self.window = window
  }
}

private final class DesktopWindowDragRecognizer: NSGestureRecognizer {
  override func mouseDown(with event: NSEvent) {
    guard let window = view?.window else {
      state = .failed
      return
    }
    state = .began
    window.performDrag(with: event)
    state = .ended
  }
}

private final class DesktopManagedWindow: NSWindow {
  override var canBecomeKey: Bool { true }
  override var canBecomeMain: Bool { true }
}

private final class DesktopWindowDelegateProxy: NSObject, NSWindowDelegate {
  weak var owner: HybridDesktopWindow?

  func windowShouldClose(_ sender: NSWindow) -> Bool {
    return owner?.handleWindowShouldClose() ?? true
  }

  func windowWillClose(_ notification: Notification) {
    owner?.handleWindowWillClose()
  }

  func windowDidBecomeKey(_ notification: Notification) {
    owner?.emitFocus()
  }

  func windowDidResignKey(_ notification: Notification) {
    owner?.emitBlur()
  }

  func windowDidMove(_ notification: Notification) {
    owner?.emitMove()
  }

  func windowDidResize(_ notification: Notification) {
    owner?.emitResize()
  }

  func windowDidEnterFullScreen(_ notification: Notification) {
    owner?.emitFullscreen(true)
  }

  func windowDidExitFullScreen(_ notification: Notification) {
    owner?.emitFullscreen(false)
  }
}

private final class DesktopWindowRegistry {
  nonisolated(unsafe) static let shared = DesktopWindowRegistry()

  private var openWindows: [String: HybridDesktopWindow] = [:]
  private var trackedWeakWindows: [WeakNSWindowBox] = []
  var lastWindowClosePolicy: LastWindowClosePolicy = .keeprunning

  private init() {
    DesktopLifecycleCoordinator.shared.addReloadHook { [weak self] in
      self?.lastWindowClosePolicy = .keeprunning
    }
  }

  func register(_ window: HybridDesktopWindow, nativeWindow: NSWindow) {
    DesktopLifecycleCoordinator.shared.ensureInstalled()
    openWindows[window.id] = window
    trackedWeakWindows.append(WeakNSWindowBox(nativeWindow))
    pruneWeak()
  }

  func unregister(id: String) {
    openWindows.removeValue(forKey: id)
    pruneWeak()
  }

  func closeAllForReload() {
    let all = Array(openWindows.values)
    openWindows.removeAll()
    for win in all {
      win.teardownNativeWindow(emitClose: false)
    }
    pruneWeak()
  }

  var openCount: Int {
    openWindows.count
  }

  var liveNativeWindowCount: Int {
    pruneWeak()
    return trackedWeakWindows.count
  }

  func applyLastWindowClosePolicy(_ policy: LastWindowClosePolicy) {
    lastWindowClosePolicy = policy
    if let host = NSApp?.delegate as? any NitroDesktopHostDelegate {
      host.shouldTerminateAfterLastWindowClosedHandler = { [weak self] in
        return self?.lastWindowClosePolicy == .quit
      }
    }
  }

  private func pruneWeak() {
    trackedWeakWindows.removeAll { $0.window == nil }
  }
}

final class HybridDesktopWindow: HybridNativeDesktopWindowSpec {
  let id: String
  private var nsWindow: DesktopManagedWindow?
  private var rootViewController: (any HybridViewControllerSpec)?
  private let delegateProxy = DesktopWindowDelegateProxy()
  private var vibrancyView: NSVisualEffectView?
  private var currentVibrancy: WindowVibrancy = .none
  private var currentTitleBarStyle: TitleBarStyle = .default
  private var isDestroyed = false
  private var bypassingShouldClose = false
  private var reloadCleanupID: UUID?

  private var shouldCloseHandler: (any Callback<(), Bool>)?
  private var focusListeners: [UUID: any Callback<(), Void>] = [:]
  private var blurListeners: [UUID: any Callback<(), Void>] = [:]
  private var moveListeners: [UUID: any Callback<WindowPosition, Void>] = [:]
  private var resizeListeners: [UUID: any Callback<WindowSize, Void>] = [:]
  private var closeListeners: [UUID: any Callback<(), Void>] = [:]
  private var fullscreenListeners: [UUID: any Callback<Bool, Void>] = [:]
  private var dragRecognizers: [UUID: (view: NSView, recognizer: DesktopWindowDragRecognizer)] = [:]

  /// Exposes the underlying `NSWindow` internally for sheet-attached dialogs.
  internal var nativeWindow: NSWindow? {
    nsWindow
  }

  init(rootViewController: any HybridViewControllerSpec, options: DesktopWindowOptions) throws {
    self.id = UUID().uuidString
    self.rootViewController = rootViewController
    try super.init()

    let width = Self.finitePositive(options.width, fallback: 640)
    let height = Self.finitePositive(options.height, fallback: 480)
    let contentSize = NSSize(width: width, height: height)

    var mask: NSWindow.StyleMask = [.titled]
    if options.closable ?? true { mask.insert(.closable) }
    if options.minimizable ?? true { mask.insert(.miniaturizable) }
    if options.resizable ?? true { mask.insert(.resizable) }

    let window = DesktopManagedWindow(
      contentRect: NSRect(origin: .zero, size: contentSize),
      styleMask: mask,
      backing: .buffered,
      defer: false
    )
    window.isReleasedWhenClosed = false
    window.title = options.title ?? ""

    if let minW = options.minWidth, let minH = options.minHeight, minW.isFinite, minH.isFinite {
      window.minSize = NSSize(width: max(1, minW), height: max(1, minH))
    } else if let minW = options.minWidth, minW.isFinite {
      window.minSize = NSSize(width: max(1, minW), height: window.minSize.height)
    } else if let minH = options.minHeight, minH.isFinite {
      window.minSize = NSSize(width: window.minSize.width, height: max(1, minH))
    }

    if let maxW = options.maxWidth, let maxH = options.maxHeight, maxW.isFinite, maxH.isFinite {
      window.maxSize = NSSize(width: max(1, maxW), height: max(1, maxH))
    } else if let maxW = options.maxWidth, maxW.isFinite {
      window.maxSize = NSSize(width: max(1, maxW), height: window.maxSize.height)
    } else if let maxH = options.maxHeight, maxH.isFinite {
      window.maxSize = NSSize(width: window.maxSize.width, height: max(1, maxH))
    }

    let vc = rootViewController.viewController
    vc.view.frame = NSRect(origin: .zero, size: contentSize)
    window.contentViewController = vc
    window.setContentSize(contentSize)

    if let x = options.x, let y = options.y, x.isFinite, y.isFinite {
      window.setFrameOrigin(Self.appKitOrigin(fromTopLeftX: x, y: y, windowHeight: window.frame.height))
    } else {
      window.center()
    }

    if let autosave = options.frameAutosaveName, !autosave.isEmpty {
      window.setFrameAutosaveName(autosave)
    }

    self.nsWindow = window
    delegateProxy.owner = self
    window.delegate = delegateProxy

    applyTitleBarStyle(options.titleBarStyle ?? .default)
    applyVibrancy(options.vibrancy ?? .none)

    if options.alwaysOnTop == true {
      window.level = .floating
    }

    DesktopWindowRegistry.shared.register(self, nativeWindow: window)
    reloadCleanupID = DesktopLifecycleCoordinator.shared.registerCleanup { [weak self] in
      self?.teardownNativeWindow(emitClose: false)
    }

    if options.show ?? true {
      window.orderFront(nil)
    }
    if options.fullscreen == true {
      window.toggleFullScreen(nil)
    }
  }

  deinit {
    if let cleanupID = reloadCleanupID {
      DesktopLifecycleCoordinator.shared.unregisterCleanup(cleanupID)
    }
    if !isDestroyed {
      teardownNativeWindow(emitClose: false)
    }
  }

  // MARK: - Properties

  var title: String {
    get { nsWindow?.title ?? "" }
    set { nsWindow?.title = newValue }
  }

  var isVisible: Bool {
    nsWindow?.isVisible ?? false
  }

  var isFocused: Bool {
    nsWindow?.isKeyWindow ?? false
  }

  var isFullscreen: Bool {
    guard let window = nsWindow else { return false }
    return window.styleMask.contains(.fullScreen)
  }

  var isMinimized: Bool {
    nsWindow?.isMiniaturized ?? false
  }

  var alwaysOnTop: Bool {
    get { (nsWindow?.level ?? .normal) == .floating }
    set { nsWindow?.level = newValue ? .floating : .normal }
  }

  var resizable: Bool {
    get { nsWindow?.styleMask.contains(.resizable) ?? false }
    set { setStyleMaskFlag(.resizable, enabled: newValue) }
  }

  var closable: Bool {
    get { nsWindow?.styleMask.contains(.closable) ?? false }
    set { setStyleMaskFlag(.closable, enabled: newValue) }
  }

  var minimizable: Bool {
    get { nsWindow?.styleMask.contains(.miniaturizable) ?? false }
    set { setStyleMaskFlag(.miniaturizable, enabled: newValue) }
  }

  var vibrancy: WindowVibrancy {
    get { currentVibrancy }
    set { applyVibrancy(newValue) }
  }

  var titleBarStyle: TitleBarStyle {
    get { currentTitleBarStyle }
    set { applyTitleBarStyle(newValue) }
  }

  // MARK: - Geometry

  func getFrame() throws -> WindowFrame {
    guard let window = nsWindow else {
      return WindowFrame(x: 0, y: 0, width: 0, height: 0)
    }
    let frame = window.frame
    let topLeft = Self.topLeftOrigin(fromAppKitFrame: frame)
    return WindowFrame(
      x: Double(topLeft.x),
      y: Double(topLeft.y),
      width: Double(frame.width),
      height: Double(frame.height)
    )
  }

  func setFrame(frame: WindowFrame) throws {
    guard let window = nsWindow else { return }
    guard frame.x.isFinite, frame.y.isFinite, frame.width.isFinite, frame.height.isFinite,
          frame.width > 0, frame.height > 0 else {
      throw RuntimeError("Window frame must have finite coordinates and positive dimensions.")
    }
    let origin = Self.appKitOrigin(fromTopLeftX: frame.x, y: frame.y, windowHeight: CGFloat(frame.height))
    let rect = NSRect(origin: origin, size: NSSize(width: frame.width, height: frame.height))
    window.setFrame(rect, display: true)
  }

  func setSize(width: Double, height: Double) throws {
    guard let window = nsWindow else { return }
    guard width.isFinite, height.isFinite, width > 0, height > 0 else {
      throw RuntimeError("Window size must have positive finite dimensions.")
    }
    let currentTopLeft = Self.topLeftOrigin(fromAppKitFrame: window.frame)
    let origin = Self.appKitOrigin(
      fromTopLeftX: Double(currentTopLeft.x),
      y: Double(currentTopLeft.y),
      windowHeight: CGFloat(height)
    )
    let rect = NSRect(origin: origin, size: NSSize(width: width, height: height))
    window.setFrame(rect, display: true)
  }

  func setPosition(x: Double, y: Double) throws {
    guard let window = nsWindow else { return }
    guard x.isFinite, y.isFinite else {
      throw RuntimeError("Window position must have finite coordinates.")
    }
    let origin = Self.appKitOrigin(fromTopLeftX: x, y: y, windowHeight: window.frame.height)
    window.setFrameOrigin(origin)
  }

  func setMinSize(width: Double, height: Double) throws {
    guard let window = nsWindow else { return }
    guard width.isFinite, height.isFinite, width >= 0, height >= 0 else {
      throw RuntimeError("Window minSize must have nonnegative finite dimensions.")
    }
    window.minSize = NSSize(width: width, height: height)
  }

  func setMaxSize(width: Double, height: Double) throws {
    guard let window = nsWindow else { return }
    guard width.isFinite, height.isFinite, width > 0, height > 0 else {
      throw RuntimeError("Window maxSize must have positive finite dimensions.")
    }
    window.maxSize = NSSize(width: width, height: height)
  }

  // MARK: - Actions

  func show() throws {
    nsWindow?.orderFront(nil)
  }

  func hide() throws {
    nsWindow?.orderOut(nil)
  }

  func focus() throws {
    nsWindow?.makeKeyAndOrderFront(nil)
  }

  func minimize() throws {
    nsWindow?.miniaturize(nil)
  }

  func setFullscreen(fullscreen: Bool) throws {
    guard let window = nsWindow else { return }
    let currentlyFull = window.styleMask.contains(.fullScreen)
    if currentlyFull != fullscreen {
      window.toggleFullScreen(nil)
    }
  }

  func close() throws {
    guard let window = nsWindow, !isDestroyed else { return }
    // `performClose` invokes `windowShouldClose` even if `.closable` is temporarily false
    // when we check the handler directly.
    if !handleWindowShouldClose() {
      return
    }
    bypassingShouldClose = true
    window.close()
    bypassingShouldClose = false
  }

  func destroy() throws {
    teardownNativeWindow(emitClose: true)
  }

  // MARK: - Drag Regions

  func addDragRegion(view: any HybridViewSpec) throws -> DesktopSubscription {
    let targetView = view.view
    let recognizer = DesktopWindowDragRecognizer()
    targetView.addGestureRecognizer(recognizer)
    let token = UUID()
    dragRecognizers[token] = (targetView, recognizer)
    return DesktopSubscription(remove: .native { [weak self] in
      guard let self, let entry = self.dragRecognizers.removeValue(forKey: token) else { return }
      MainActor.assumeIsolated {
        entry.view.removeGestureRecognizer(entry.recognizer)
      }
    })
  }

  // MARK: - Handlers & Listeners

  func setShouldCloseHandler(handler: (any Callback<(), Bool>)?) throws {
    self.shouldCloseHandler = handler
  }

  func addOnFocusListener(listener: any Callback<(), Void>) throws -> DesktopSubscription {
    let token = UUID()
    focusListeners[token] = listener
    return DesktopSubscription(remove: .native { [weak self] in
      self?.focusListeners.removeValue(forKey: token)
    })
  }

  func addOnBlurListener(listener: any Callback<(), Void>) throws -> DesktopSubscription {
    let token = UUID()
    blurListeners[token] = listener
    return DesktopSubscription(remove: .native { [weak self] in
      self?.blurListeners.removeValue(forKey: token)
    })
  }

  func addOnMoveListener(listener: any Callback<WindowPosition, Void>) throws -> DesktopSubscription {
    let token = UUID()
    moveListeners[token] = listener
    return DesktopSubscription(remove: .native { [weak self] in
      self?.moveListeners.removeValue(forKey: token)
    })
  }

  func addOnResizeListener(listener: any Callback<WindowSize, Void>) throws -> DesktopSubscription {
    let token = UUID()
    resizeListeners[token] = listener
    return DesktopSubscription(remove: .native { [weak self] in
      self?.resizeListeners.removeValue(forKey: token)
    })
  }

  func addOnCloseListener(listener: any Callback<(), Void>) throws -> DesktopSubscription {
    let token = UUID()
    closeListeners[token] = listener
    return DesktopSubscription(remove: .native { [weak self] in
      self?.closeListeners.removeValue(forKey: token)
    })
  }

  func addOnFullscreenChangeListener(listener: any Callback<Bool, Void>) throws -> DesktopSubscription {
    let token = UUID()
    fullscreenListeners[token] = listener
    return DesktopSubscription(remove: .native { [weak self] in
      self?.fullscreenListeners.removeValue(forKey: token)
    })
  }

  // MARK: - Static Policy & Diagnostics

  static func setLastWindowClosePolicy(policy: LastWindowClosePolicy) throws {
    DesktopWindowRegistry.shared.applyLastWindowClosePolicy(policy)
  }

  static func getLastWindowClosePolicy() throws -> LastWindowClosePolicy {
    return DesktopWindowRegistry.shared.lastWindowClosePolicy
  }

  static func getOpenWindowCount() throws -> Double {
    return Double(DesktopWindowRegistry.shared.openCount)
  }

  static func getLiveNativeWindowCount() throws -> Double {
    return Double(DesktopWindowRegistry.shared.liveNativeWindowCount)
  }

  // MARK: - Delegate Callbacks

  fileprivate func handleWindowShouldClose() -> Bool {
    if bypassingShouldClose || isDestroyed {
      return true
    }
    guard let shouldCloseHandler else { return true }
    do {
      return try shouldCloseHandler.callSync()
    } catch {
      DesktopErrorHandler.report(error)
      return true
    }
  }

  fileprivate func handleWindowWillClose() {
    guard !isDestroyed else { return }
    let listeners = Array(closeListeners.values)
    for listener in listeners {
      do {
        try listener.callSync()
      } catch {
        DesktopErrorHandler.report(error)
      }
    }
    // Defer teardown to the next runloop turn so JS close listeners can flush React unmount first.
    DispatchQueue.main.async { [weak self] in
      self?.teardownNativeWindow(emitClose: false)
    }
  }

  fileprivate func emitFocus() {
    for listener in focusListeners.values {
      do { try listener.callSync() } catch { DesktopErrorHandler.report(error) }
    }
  }

  fileprivate func emitBlur() {
    for listener in blurListeners.values {
      do { try listener.callSync() } catch { DesktopErrorHandler.report(error) }
    }
  }

  fileprivate func emitMove() {
    guard let window = nsWindow else { return }
    let origin = Self.topLeftOrigin(fromAppKitFrame: window.frame)
    let pos = WindowPosition(x: Double(origin.x), y: Double(origin.y))
    for listener in moveListeners.values {
      do { try listener.callSync(pos) } catch { DesktopErrorHandler.report(error) }
    }
  }

  fileprivate func emitResize() {
    guard let window = nsWindow else { return }
    let size = WindowSize(
      width: Double(window.frame.width),
      height: Double(window.frame.height)
    )
    for listener in resizeListeners.values {
      do { try listener.callSync(size) } catch { DesktopErrorHandler.report(error) }
    }
  }

  fileprivate func emitFullscreen(_ full: Bool) {
    for listener in fullscreenListeners.values {
      do { try listener.callSync(full) } catch { DesktopErrorHandler.report(error) }
    }
  }

  // MARK: - Teardown & Styling Helpers

  fileprivate func teardownNativeWindow(emitClose: Bool) {
    guard !isDestroyed else { return }
    isDestroyed = true

    if emitClose {
      let listeners = Array(closeListeners.values)
      for listener in listeners {
        do { try listener.callSync() } catch { DesktopErrorHandler.report(error) }
      }
    }

    if let cleanupID = reloadCleanupID {
      DesktopLifecycleCoordinator.shared.unregisterCleanup(cleanupID)
      reloadCleanupID = nil
    }

    for (_, entry) in dragRecognizers {
      entry.view.removeGestureRecognizer(entry.recognizer)
    }
    dragRecognizers.removeAll()

    shouldCloseHandler = nil
    focusListeners.removeAll()
    blurListeners.removeAll()
    moveListeners.removeAll()
    resizeListeners.removeAll()
    closeListeners.removeAll()
    fullscreenListeners.removeAll()

    vibrancyView?.removeFromSuperview()
    vibrancyView = nil

    if let window = nsWindow {
      delegateProxy.owner = nil
      MainActor.assumeIsolated {
        NitroWindowTeardown.teardown(window)
      }
    }
    nsWindow = nil
    rootViewController = nil
    DesktopWindowRegistry.shared.unregister(id: id)
  }

  private func setStyleMaskFlag(_ flag: NSWindow.StyleMask, enabled: Bool) {
    guard let window = nsWindow else { return }
    if enabled {
      window.styleMask.insert(flag)
    } else {
      window.styleMask.remove(flag)
    }
  }

  private func applyTitleBarStyle(_ style: TitleBarStyle) {
    currentTitleBarStyle = style
    guard let window = nsWindow else { return }
    switch style {
    case .default:
      window.styleMask.remove(.fullSizeContentView)
      window.titlebarAppearsTransparent = false
      window.titleVisibility = .visible
      window.standardWindowButton(.closeButton)?.isHidden = false
      window.standardWindowButton(.miniaturizeButton)?.isHidden = false
      window.standardWindowButton(.zoomButton)?.isHidden = false
    case .transparent:
      window.styleMask.insert(.fullSizeContentView)
      window.titlebarAppearsTransparent = true
      window.titleVisibility = .visible
      window.standardWindowButton(.closeButton)?.isHidden = false
      window.standardWindowButton(.miniaturizeButton)?.isHidden = false
      window.standardWindowButton(.zoomButton)?.isHidden = false
    case .hiddeninset:
      window.styleMask.insert(.fullSizeContentView)
      window.titlebarAppearsTransparent = true
      window.titleVisibility = .hidden
      window.standardWindowButton(.closeButton)?.isHidden = false
      window.standardWindowButton(.miniaturizeButton)?.isHidden = false
      window.standardWindowButton(.zoomButton)?.isHidden = false
    case .hidden:
      window.styleMask.insert(.fullSizeContentView)
      window.titlebarAppearsTransparent = true
      window.titleVisibility = .hidden
      window.standardWindowButton(.closeButton)?.isHidden = true
      window.standardWindowButton(.miniaturizeButton)?.isHidden = true
      window.standardWindowButton(.zoomButton)?.isHidden = true
    }
  }

  private func applyVibrancy(_ vibrancy: WindowVibrancy) {
    currentVibrancy = vibrancy
    guard let window = nsWindow, let contentView = window.contentView else { return }
    if vibrancy == .none {
      vibrancyView?.removeFromSuperview()
      vibrancyView = nil
      window.isOpaque = true
      window.backgroundColor = .windowBackgroundColor
      return
    }

    let effectView: NSVisualEffectView
    if let existing = vibrancyView {
      effectView = existing
    } else {
      let created = NSVisualEffectView(frame: contentView.bounds)
      created.autoresizingMask = [.width, .height]
      created.blendingMode = .behindWindow
      created.state = .followsWindowActiveState
      contentView.addSubview(created, positioned: .below, relativeTo: nil)
      vibrancyView = created
      effectView = created
    }
    effectView.material = Self.visualEffectMaterial(for: vibrancy)
    window.isOpaque = false
    window.backgroundColor = .clear
  }

  private static func visualEffectMaterial(for vibrancy: WindowVibrancy) -> NSVisualEffectView.Material {
    switch vibrancy {
    case .none, .window: return .windowBackground
    case .sidebar: return .sidebar
    case .hud: return .hudWindow
    case .popover: return .popover
    case .sheet: return .sheet
    case .underwindow: return .underWindowBackground
    case .header: return .headerView
    }
  }

  private static func finitePositive(_ value: Double?, fallback: CGFloat) -> CGFloat {
    guard let value, value.isFinite, value > 0 else { return fallback }
    return CGFloat(value)
  }

  private static func primaryScreenMaxY() -> CGFloat {
    return NSScreen.screens.first?.frame.maxY ?? 900
  }

  private static func appKitOrigin(fromTopLeftX x: Double, y: Double, windowHeight: CGFloat) -> NSPoint {
    let screenHeight = primaryScreenMaxY()
    return NSPoint(x: CGFloat(x), y: screenHeight - CGFloat(y) - windowHeight)
  }

  private static func topLeftOrigin(fromAppKitFrame frame: NSRect) -> NSPoint {
    let screenHeight = primaryScreenMaxY()
    return NSPoint(x: frame.origin.x, y: screenHeight - frame.origin.y - frame.height)
  }
}
