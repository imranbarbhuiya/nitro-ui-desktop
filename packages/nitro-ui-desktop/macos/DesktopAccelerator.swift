internal import AppKit
internal import Carbon.HIToolbox
internal import Foundation
internal import NitroModules

/// A keyboard accelerator such as `CmdOrCtrl+Shift+S`, shared by menu item shortcuts and global
/// shortcuts. Tokens are separated by `+` and matched case-insensitively; `Cmd++` and `Plus`
/// name the `+` key.
struct DesktopAccelerator {
  struct Modifiers: OptionSet {
    let rawValue: Int
    static let command = Modifiers(rawValue: 1 << 0)
    static let control = Modifiers(rawValue: 1 << 1)
    static let option = Modifiers(rawValue: 1 << 2)
    static let shift = Modifiers(rawValue: 1 << 3)
  }

  private struct Key {
    /// The character AppKit matches for a menu key equivalent.
    let menuKeyEquivalent: String
    /// The Carbon virtual key code, or `nil` when the key has no fixed physical key.
    let virtualKeyCode: Int?
  }

  let modifiers: Modifiers
  /// The canonical key name, for example `"s"`, `"f5"` or `"pageup"`.
  let keyName: String
  private let key: Key

  var menuKeyEquivalent: String {
    key.menuKeyEquivalent
  }

  var menuModifierFlags: NSEvent.ModifierFlags {
    var flags: NSEvent.ModifierFlags = []
    if modifiers.contains(.command) { flags.insert(.command) }
    if modifiers.contains(.control) { flags.insert(.control) }
    if modifiers.contains(.option) { flags.insert(.option) }
    if modifiers.contains(.shift) { flags.insert(.shift) }
    return flags
  }

  var carbonModifiers: UInt32 {
    var flags: UInt32 = 0
    if modifiers.contains(.command) { flags |= UInt32(cmdKey) }
    if modifiers.contains(.control) { flags |= UInt32(controlKey) }
    if modifiers.contains(.option) { flags |= UInt32(optionKey) }
    if modifiers.contains(.shift) { flags |= UInt32(shiftKey) }
    return flags
  }

  var virtualKeyCode: UInt32? {
    key.virtualKeyCode.map(UInt32.init)
  }

  /// A spelling-independent form used to detect duplicate registrations.
  var normalized: String {
    let names: [(Modifiers, String)] = [(.option, "alt"), (.command, "cmd"), (.control, "ctrl"), (.shift, "shift")]
    return (names.filter { modifiers.contains($0.0) }.map(\.1) + [keyName]).joined(separator: "+")
  }

  static func parse(_ accelerator: String) throws -> DesktopAccelerator {
    var body = accelerator.trimmingCharacters(in: .whitespaces)
    var tokens: [String] = []
    // A trailing `+` after a separator, or the whole string `+`, is the plus key.
    if body == "+" || body.hasSuffix("++") {
      body.removeLast(body == "+" ? 1 : 2)
      tokens.append("+")
    }
    if !body.isEmpty {
      let parts = body.split(separator: "+", omittingEmptySubsequences: false)
        .map { $0.trimmingCharacters(in: .whitespaces).lowercased() }
      guard !parts.contains(where: \.isEmpty) else {
        throw RuntimeError("Invalid accelerator '\(accelerator)': expected keys separated by '+', such as 'CmdOrCtrl+S'.")
      }
      tokens.insert(contentsOf: parts, at: 0)
    }
    guard !tokens.isEmpty else {
      throw RuntimeError("Accelerator must not be empty.")
    }

    var modifiers: Modifiers = []
    var keyName: String?
    for token in tokens {
      switch token {
      case "cmd", "command", "meta", "super", "cmdorctrl", "commandorcontrol":
        modifiers.insert(.command)
      case "ctrl", "control":
        modifiers.insert(.control)
      case "alt", "option", "opt":
        modifiers.insert(.option)
      case "shift":
        modifiers.insert(.shift)
      default:
        guard keyName == nil else {
          throw RuntimeError("Accelerator '\(accelerator)' names more than one key.")
        }
        keyName = aliases[token] ?? token
      }
    }
    guard let keyName else {
      throw RuntimeError("Accelerator '\(accelerator)' needs a key besides its modifiers.")
    }
    guard let key = keys[keyName] else {
      throw RuntimeError("Unknown key '\(keyName)' in accelerator '\(accelerator)'.")
    }
    return DesktopAccelerator(modifiers: modifiers, keyName: keyName, key: key)
  }

  private static let aliases: [String: String] = [
    "plus": "+", "minus": "-", "enter": "return", "esc": "escape",
    "arrowup": "up", "arrowdown": "down", "arrowleft": "left", "arrowright": "right",
  ]

  private static let keys: [String: Key] = {
    func function(_ character: Int) -> String {
      String(Character(UnicodeScalar(UInt16(character))!))
    }
    var table: [String: Key] = [:]
    let characterKeys: [(String, Int)] = [
      ("a", kVK_ANSI_A), ("b", kVK_ANSI_B), ("c", kVK_ANSI_C), ("d", kVK_ANSI_D), ("e", kVK_ANSI_E),
      ("f", kVK_ANSI_F), ("g", kVK_ANSI_G), ("h", kVK_ANSI_H), ("i", kVK_ANSI_I), ("j", kVK_ANSI_J),
      ("k", kVK_ANSI_K), ("l", kVK_ANSI_L), ("m", kVK_ANSI_M), ("n", kVK_ANSI_N), ("o", kVK_ANSI_O),
      ("p", kVK_ANSI_P), ("q", kVK_ANSI_Q), ("r", kVK_ANSI_R), ("s", kVK_ANSI_S), ("t", kVK_ANSI_T),
      ("u", kVK_ANSI_U), ("v", kVK_ANSI_V), ("w", kVK_ANSI_W), ("x", kVK_ANSI_X), ("y", kVK_ANSI_Y),
      ("z", kVK_ANSI_Z),
      ("0", kVK_ANSI_0), ("1", kVK_ANSI_1), ("2", kVK_ANSI_2), ("3", kVK_ANSI_3), ("4", kVK_ANSI_4),
      ("5", kVK_ANSI_5), ("6", kVK_ANSI_6), ("7", kVK_ANSI_7), ("8", kVK_ANSI_8), ("9", kVK_ANSI_9),
      ("-", kVK_ANSI_Minus), ("=", kVK_ANSI_Equal), ("[", kVK_ANSI_LeftBracket), ("]", kVK_ANSI_RightBracket),
      (";", kVK_ANSI_Semicolon), ("'", kVK_ANSI_Quote), (",", kVK_ANSI_Comma), (".", kVK_ANSI_Period),
      ("/", kVK_ANSI_Slash), ("\\", kVK_ANSI_Backslash), ("`", kVK_ANSI_Grave),
    ]
    for (name, code) in characterKeys {
      table[name] = Key(menuKeyEquivalent: name, virtualKeyCode: code)
    }
    // `+` is Shift+= on ANSI keyboards, so it only works as a menu key equivalent.
    table["+"] = Key(menuKeyEquivalent: "+", virtualKeyCode: nil)
    table["space"] = Key(menuKeyEquivalent: " ", virtualKeyCode: kVK_Space)
    table["return"] = Key(menuKeyEquivalent: "\r", virtualKeyCode: kVK_Return)
    table["tab"] = Key(menuKeyEquivalent: "\t", virtualKeyCode: kVK_Tab)
    table["escape"] = Key(menuKeyEquivalent: "\u{1B}", virtualKeyCode: kVK_Escape)
    table["backspace"] = Key(menuKeyEquivalent: function(NSDeleteCharacter), virtualKeyCode: kVK_Delete)
    table["delete"] = Key(menuKeyEquivalent: function(NSDeleteFunctionKey), virtualKeyCode: kVK_ForwardDelete)
    table["up"] = Key(menuKeyEquivalent: function(NSUpArrowFunctionKey), virtualKeyCode: kVK_UpArrow)
    table["down"] = Key(menuKeyEquivalent: function(NSDownArrowFunctionKey), virtualKeyCode: kVK_DownArrow)
    table["left"] = Key(menuKeyEquivalent: function(NSLeftArrowFunctionKey), virtualKeyCode: kVK_LeftArrow)
    table["right"] = Key(menuKeyEquivalent: function(NSRightArrowFunctionKey), virtualKeyCode: kVK_RightArrow)
    table["home"] = Key(menuKeyEquivalent: function(NSHomeFunctionKey), virtualKeyCode: kVK_Home)
    table["end"] = Key(menuKeyEquivalent: function(NSEndFunctionKey), virtualKeyCode: kVK_End)
    table["pageup"] = Key(menuKeyEquivalent: function(NSPageUpFunctionKey), virtualKeyCode: kVK_PageUp)
    table["pagedown"] = Key(menuKeyEquivalent: function(NSPageDownFunctionKey), virtualKeyCode: kVK_PageDown)
    let functionKeyCodes = [
      kVK_F1, kVK_F2, kVK_F3, kVK_F4, kVK_F5, kVK_F6, kVK_F7, kVK_F8, kVK_F9, kVK_F10,
      kVK_F11, kVK_F12, kVK_F13, kVK_F14, kVK_F15, kVK_F16, kVK_F17, kVK_F18, kVK_F19, kVK_F20,
    ]
    for (index, code) in functionKeyCodes.enumerated() {
      table["f\(index + 1)"] = Key(menuKeyEquivalent: function(NSF1FunctionKey + index), virtualKeyCode: code)
    }
    return table
  }()
}
