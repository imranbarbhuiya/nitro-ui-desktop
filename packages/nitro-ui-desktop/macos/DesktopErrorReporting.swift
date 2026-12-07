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

/// Public in-process testing helpers for driving shortcuts and tray items without host input.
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

