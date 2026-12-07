public import AppKit
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer

/// Reports errors thrown from JS callbacks invoked asynchronously from desktop UI events.
enum DesktopErrorHandler {
  static func report(_ error: any Error) {
    UIErrorHandler.report(error)
  }
}

/// Listeners called in the order they were added. `forEach` walks a copy, so a listener may add
/// or remove listeners while it runs.
struct OrderedListeners<Listener> {
  private var entries: [(id: UUID, listener: Listener)] = []

  var isEmpty: Bool {
    entries.isEmpty
  }

  mutating func add(_ listener: Listener) -> UUID {
    let id = UUID()
    entries.append((id, listener))
    return id
  }

  mutating func remove(_ id: UUID) {
    entries.removeAll { $0.id == id }
  }

  mutating func removeAll() {
    entries.removeAll()
  }

  /// Calls `body` for each listener and reports errors it throws.
  func forEach(_ body: (Listener) throws -> Void) {
    for entry in entries {
      do {
        try body(entry.listener)
      } catch {
        DesktopErrorHandler.report(error)
      }
    }
  }
}

/// Events that arrived while nobody listened, such as the files an app was launched with. They
/// are delivered in order to the first listener, and later events wait behind them until then.
/// Holds at most `capacity` events, dropping the oldest, and is cleared on reload.
struct PendingEvents<Event> {
  private static var capacity: Int { 64 }
  private var events: [Event] = []

  var isEmpty: Bool {
    events.isEmpty
  }

  mutating func append(_ event: Event) {
    events.append(event)
    if events.count > Self.capacity {
      events.removeFirst(events.count - Self.capacity)
    }
  }

  mutating func takeAll() -> [Event] {
    defer { events.removeAll() }
    return events
  }

  mutating func removeAll() {
    events.removeAll()
  }
}

/// Coordinates runtime-reload teardown across all desktop subsystems (windows, trays,
/// shortcuts, app listeners) via `NitroDesktopHostDelegate.beforeReloadHandler`.
///
/// Per-object cleanups (`registerCleanup`) run once, on the next reload. Process-wide subsystems
/// use `addReloadHook`, which runs on every reload.
final class DesktopLifecycleCoordinator {
  nonisolated(unsafe) static let shared = DesktopLifecycleCoordinator()

  private var cleanupHandlers: [UUID: () -> Void] = [:]
  private var reloadHooks: [() -> Void] = []
  private var installed = false

  private init() {}

  func ensureInstalled() {
    guard !installed, let host = NSApp?.delegate as? any NitroDesktopHostDelegate else {
      return
    }
    installed = true
    let previous = host.beforeReloadHandler
    host.beforeReloadHandler = { [weak self] in
      self?.runAllCleanups()
      previous?()
    }
  }

  /// Returns the app delegate's host hooks, or throws when the delegate does not provide them.
  static func requireHost(for feature: String) throws -> any NitroDesktopHostDelegate {
    guard let host = NSApp?.delegate as? any NitroDesktopHostDelegate else {
      throw RuntimeError(
        "\(feature) needs an app delegate that adopts NitroDesktopHostDelegate, such as NitroUIAppDelegate."
      )
    }
    return host
  }

  func registerCleanup(_ handler: @escaping () -> Void) -> UUID {
    ensureInstalled()
    let id = UUID()
    cleanupHandlers[id] = handler
    return id
  }

  func unregisterCleanup(_ id: UUID) {
    cleanupHandlers.removeValue(forKey: id)
  }

  /// Runs `hook` before every runtime reload, after the per-object cleanups.
  func addReloadHook(_ hook: @escaping () -> Void) {
    ensureInstalled()
    reloadHooks.append(hook)
  }

  private func runAllCleanups() {
    let handlers = Array(cleanupHandlers.values)
    cleanupHandlers.removeAll()
    for handler in handlers {
      handler()
    }
    for hook in reloadHooks {
      hook()
    }
  }
}

/// In-process hooks the example app's self-tests use to drive shortcuts, trays, menus and
/// notifications without host input. Not part of the supported API; they may change in any release.
public enum DesktopDiagnostics {
  @MainActor
  public static func dispatchShortcut(id: String) -> Bool {
    return HybridDesktopShortcuts.dispatchShortcutForTesting(id: id)
  }

  @MainActor
  public static func simulateTrayLeftClick(title: String) -> Bool {
    return HybridDesktopTray.simulateLeftClickForTesting(title: title)
  }

  @MainActor
  public static func simulateTrayRightClick(title: String) -> Bool {
    return HybridDesktopTray.simulateRightClickForTesting(title: title)
  }

  @MainActor
  public static func trayHasAttachedMenu(title: String) -> Bool {
    return HybridDesktopTray.hasAttachedMenuForTesting(title: title)
  }

  @MainActor
  public static func invokeTrayButtonAction(title: String) -> Bool {
    return HybridDesktopTray.invokeButtonActionForTesting(title: title)
  }

  @MainActor
  public static var activeTrayMenu: NSMenu? {
    return HybridDesktopTray.activeTrayMenuForTesting
  }

  @MainActor
  public static var activeTrayCount: Int {
    return HybridDesktopTray.activeTrayCountForTesting
  }

  @MainActor
  public static func inspectNotificationDelegate() -> (
    isCenterAvailable: Bool,
    isDelegateInstalled: Bool,
    respondsToWillPresent: Bool,
    respondsToDidReceive: Bool,
    willPresentOptionsRaw: UInt
  ) {
    return HybridDesktopNotifications.inspectDelegateForTesting()
  }

  @MainActor
  public static func dispatchNotificationClick(id: String, actionId: String = "default") {
    HybridDesktopNotifications.dispatchClickForTesting(id: id, actionId: actionId)
  }

  @MainActor
  public static func findInteractionView(in view: NSView) -> NSView? {
    if let interaction = view as? DesktopInteractionView {
      return interaction
    }
    for sub in view.subviews {
      if let found = findInteractionView(in: sub) {
        return found
      }
    }
    return nil
  }

  @MainActor
  public static var activeContextMenu: NSMenu? {
    return DesktopMenuBuilder.activeContextMenuForTesting
  }

  @MainActor
  public static func clearActiveContextMenuForTesting() {
    DesktopMenuBuilder.activeContextMenuForTesting = nil
  }

  @MainActor
  public static func inspectDragSource(in view: NSView) -> (itemCount: Int, hasText: Bool, hasFile: Bool) {
    guard let interaction = findInteractionView(in: view) as? DesktopInteractionView,
          let payload = interaction.owner?.dragSourcePayload else {
      return (0, false, false)
    }
    let items = interaction.buildDraggingItems(for: payload)
    let hasText = payload.text != nil && !(payload.text?.isEmpty ?? true)
    let hasFile = !payload.files.isEmpty
    return (items.count, hasText, hasFile)
  }
}

