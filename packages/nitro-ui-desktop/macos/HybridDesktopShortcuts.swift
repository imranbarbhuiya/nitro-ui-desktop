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
  private var cleanupInstalled = false

  private init() {}

  func register(accelerator: String, onTrigger: any Callback<(), Void>) throws -> String {
    let parsed = try Self.parseAccelerator(accelerator)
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
      parsed.keyCode,
      parsed.modifiers,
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
    guard let parsed = try? Self.parseAccelerator(accelerator) else { return false }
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
    if !cleanupInstalled {
      cleanupInstalled = true
      _ = DesktopLifecycleCoordinator.shared.registerCleanup { [weak self] in
        self?.unregisterAll()
      }
    }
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

  private static func parseAccelerator(
    _ accelerator: String
  ) throws -> (keyCode: UInt32, modifiers: UInt32, normalized: String) {
    let tokens = accelerator
      .split(separator: "+")
      .map { $0.trimmingCharacters(in: .whitespaces).lowercased() }
      .filter { !$0.isEmpty }
    guard !tokens.isEmpty else {
      throw RuntimeError("Global shortcut accelerator must not be empty.")
    }

    var modifiers: UInt32 = 0
    var modNames: [String] = []
    var keyToken: String?

    for token in tokens {
      switch token {
      case "cmd", "command", "meta", "super", "cmdorctrl", "commandorcontrol":
        if (modifiers & UInt32(cmdKey)) == 0 {
          modifiers |= UInt32(cmdKey)
          modNames.append("cmd")
        }
      case "ctrl", "control":
        if (modifiers & UInt32(controlKey)) == 0 {
          modifiers |= UInt32(controlKey)
          modNames.append("ctrl")
        }
      case "alt", "option", "opt":
        if (modifiers & UInt32(optionKey)) == 0 {
          modifiers |= UInt32(optionKey)
          modNames.append("alt")
        }
      case "shift":
        if (modifiers & UInt32(shiftKey)) == 0 {
          modifiers |= UInt32(shiftKey)
          modNames.append("shift")
        }
      default:
        guard keyToken == nil else {
          throw RuntimeError("Global shortcut '\(accelerator)' specifies multiple keys.")
        }
        keyToken = token
      }
    }

    guard let key = keyToken else {
      throw RuntimeError(
        "Global shortcut '\(accelerator)' must include a non-modifier key. "
          + "Modifier-only global shortcuts are unsupported without Accessibility permission."
      )
    }
    guard let keyCode = virtualKeyCode(for: key) else {
      throw RuntimeError("Unsupported key '\(key)' in global shortcut '\(accelerator)'.")
    }

    let normalized = (modNames.sorted() + [key]).joined(separator: "+")
    return (keyCode, modifiers, normalized)
  }

  private static func virtualKeyCode(for key: String) -> UInt32? {
    let map: [String: Int] = [
      "a": kVK_ANSI_A, "b": kVK_ANSI_B, "c": kVK_ANSI_C, "d": kVK_ANSI_D,
      "e": kVK_ANSI_E, "f": kVK_ANSI_F, "g": kVK_ANSI_G, "h": kVK_ANSI_H,
      "i": kVK_ANSI_I, "j": kVK_ANSI_J, "k": kVK_ANSI_K, "l": kVK_ANSI_L,
      "m": kVK_ANSI_M, "n": kVK_ANSI_N, "o": kVK_ANSI_O, "p": kVK_ANSI_P,
      "q": kVK_ANSI_Q, "r": kVK_ANSI_R, "s": kVK_ANSI_S, "t": kVK_ANSI_T,
      "u": kVK_ANSI_U, "v": kVK_ANSI_V, "w": kVK_ANSI_W, "x": kVK_ANSI_X,
      "y": kVK_ANSI_Y, "z": kVK_ANSI_Z,
      "0": kVK_ANSI_0, "1": kVK_ANSI_1, "2": kVK_ANSI_2, "3": kVK_ANSI_3,
      "4": kVK_ANSI_4, "5": kVK_ANSI_5, "6": kVK_ANSI_6, "7": kVK_ANSI_7,
      "8": kVK_ANSI_8, "9": kVK_ANSI_9,
      "space": kVK_Space, "return": kVK_Return, "enter": kVK_Return,
      "tab": kVK_Tab, "escape": kVK_Escape, "esc": kVK_Escape,
      "backspace": kVK_Delete, "delete": kVK_ForwardDelete,
      "up": kVK_UpArrow, "down": kVK_DownArrow, "left": kVK_LeftArrow, "right": kVK_RightArrow,
      "f1": kVK_F1, "f2": kVK_F2, "f3": kVK_F3, "f4": kVK_F4,
      "f5": kVK_F5, "f6": kVK_F6, "f7": kVK_F7, "f8": kVK_F8,
      "f9": kVK_F9, "f10": kVK_F10, "f11": kVK_F11, "f12": kVK_F12,
      "-": kVK_ANSI_Minus, "=": kVK_ANSI_Equal, "[": kVK_ANSI_LeftBracket,
      "]": kVK_ANSI_RightBracket, ";": kVK_ANSI_Semicolon, "'": kVK_ANSI_Quote,
      ",": kVK_ANSI_Comma, ".": kVK_ANSI_Period, "/": kVK_ANSI_Slash,
      "\\": kVK_ANSI_Backslash, "`": kVK_ANSI_Grave,
    ]
    return map[key].map(UInt32.init)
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
