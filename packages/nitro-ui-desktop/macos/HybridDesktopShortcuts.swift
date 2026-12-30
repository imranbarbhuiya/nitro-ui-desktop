internal import Carbon.HIToolbox
internal import Foundation
internal import NitroModules

private struct RegisteredHotKey {
  let id: String
  let numericID: UInt32
  let normalizedAccelerator: String
  let hotKeyRef: EventHotKeyRef
  let onTrigger: any Callback<(), Void>
}

/// Global keyboard shortcuts implemented with Carbon `RegisterEventHotKey`.
/// Works across all applications without requiring macOS Accessibility or Input Monitoring permission.
/// Limitations: requires a non-modifier key (modifier-only triggers require Accessibility/CGEventTap)
/// and cannot override system-reserved shortcuts already claimed by macOS.
private final class DesktopShortcutsManager {
  nonisolated(unsafe) static let shared = DesktopShortcutsManager()

  private let signature: OSType = 0x4E54524F // 'NTRO'
  private var nextNumericID: UInt32 = 1
  private var byNumericID: [UInt32: RegisteredHotKey] = [:]
  private var byStringID: [String: UInt32] = [:]
  private var eventHandlerRef: EventHandlerRef?

  private init() {
    DesktopLifecycleCoordinator.shared.addReloadHook { [weak self] in
      self?.unregisterAll()
    }
  }

  func register(accelerator: String, onTrigger: any Callback<(), Void>) throws -> String {
    let parsed = try DesktopAccelerator.parse(accelerator)
    guard let keyCode = parsed.virtualKeyCode else {
      throw RuntimeError("Key '\(parsed.keyName)' in '\(accelerator)' has no fixed key and cannot be a global shortcut.")
    }
    let normalized = parsed.normalized
    if byNumericID.values.contains(where: { $0.normalizedAccelerator == normalized }) {
      throw RuntimeError("Global shortcut '\(accelerator)' is already registered.")
    }

    try ensureEventHandlerInstalled()

    let numericID = nextNumericID
    nextNumericID &+= 1
    let hotKeyID = EventHotKeyID(signature: signature, id: numericID)
    var hotKeyRef: EventHotKeyRef?
    let status = RegisterEventHotKey(
      keyCode,
      parsed.carbonModifiers,
      hotKeyID,
      GetApplicationEventTarget(),
      0,
      &hotKeyRef
    )
    guard status == noErr, let hotKeyRef else {
      throw RuntimeError(
        "Failed to register global shortcut '\(accelerator)' (OSStatus=\(status)). "
          + "The shortcut may be reserved by the system."
      )
    }

    let id = UUID().uuidString
    let entry = RegisteredHotKey(
      id: id,
      numericID: numericID,
      normalizedAccelerator: normalized,
      hotKeyRef: hotKeyRef,
      onTrigger: onTrigger
    )
    byNumericID[numericID] = entry
    byStringID[id] = numericID
    return id
  }

  func unregister(id: String) {
    guard let numericID = byStringID.removeValue(forKey: id),
          let entry = byNumericID.removeValue(forKey: numericID) else {
      return
    }
    UnregisterEventHotKey(entry.hotKeyRef)
  }

  func unregisterAll() {
    for entry in byNumericID.values {
      UnregisterEventHotKey(entry.hotKeyRef)
    }
    byNumericID.removeAll()
    byStringID.removeAll()
  }

  func isRegistered(accelerator: String) -> Bool {
    guard let parsed = try? DesktopAccelerator.parse(accelerator) else { return false }
    return byNumericID.values.contains { $0.normalizedAccelerator == parsed.normalized }
  }

  func dispatchHotKey(numericID: UInt32) -> Bool {
    guard let entry = byNumericID[numericID] else { return false }
    do {
      try entry.onTrigger.callSync()
    } catch {
      DesktopErrorHandler.report(error)
    }
    return true
  }

  func dispatchByStringID(_ id: String) -> Bool {
    guard let numericID = byStringID[id] else { return false }
    return dispatchHotKey(numericID: numericID)
  }

  private func ensureEventHandlerInstalled() throws {
    DesktopLifecycleCoordinator.shared.ensureInstalled()
    guard eventHandlerRef == nil else { return }
    var eventSpec = EventTypeSpec(
      eventClass: OSType(kEventClassKeyboard),
      eventKind: UInt32(kEventHotKeyPressed)
    )
    let status = InstallEventHandler(
      GetApplicationEventTarget(),
      { _, eventRef, _ -> OSStatus in
        guard let eventRef else { return OSStatus(eventNotHandledErr) }
        var hotKeyID = EventHotKeyID()
        let err = GetEventParameter(
          eventRef,
          EventParamName(kEventParamDirectObject),
          EventParamType(typeEventHotKeyID),
          nil,
          MemoryLayout<EventHotKeyID>.size,
          nil,
          &hotKeyID
        )
        guard err == noErr else { return err }
        // Other code in the app can register hot keys of its own, with ids that match ours.
        guard hotKeyID.signature == DesktopShortcutsManager.shared.signature else { return OSStatus(eventNotHandledErr) }
        if DesktopShortcutsManager.shared.dispatchHotKey(numericID: hotKeyID.id) {
          return noErr
        }
        return OSStatus(eventNotHandledErr)
      },
      1,
      &eventSpec,
      nil,
      &eventHandlerRef
    )
    guard status == noErr else {
      throw RuntimeError("Failed to install Carbon hotkey event handler (OSStatus=\(status)).")
    }
  }
}

final class HybridDesktopShortcuts: HybridNativeDesktopShortcutsSpec {
  public static func dispatchShortcutForTesting(id: String) -> Bool {
    return DesktopShortcutsManager.shared.dispatchByStringID(id)
  }

  static func registerShortcut(accelerator: String, onTrigger: any Callback<(), Void>) throws -> String {
    return try DesktopShortcutsManager.shared.register(accelerator: accelerator, onTrigger: onTrigger)
  }

  static func unregisterShortcut(id: String) throws {
    DesktopShortcutsManager.shared.unregister(id: id)
  }

  static func unregisterAll() throws {
    DesktopShortcutsManager.shared.unregisterAll()
  }

  static func isRegistered(accelerator: String) throws -> Bool {
    return DesktopShortcutsManager.shared.isRegistered(accelerator: accelerator)
  }
}
