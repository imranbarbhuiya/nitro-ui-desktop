internal import AppKit
internal import Foundation
internal import NitroModules

final class HybridAppearance: HybridAppearanceSpec {
  private var listeners: [UUID: (ColorSchemeName) -> Void] = [:]
  private var observation: NSKeyValueObservation?
  private var lastColorScheme: ColorSchemeName?

  override init() throws {
    try super.init()
    if let app = NSApp {
      lastColorScheme = Self.colorScheme(for: app.effectiveAppearance)
      observation = app.observe(\.effectiveAppearance, options: [.new]) { [weak self] app, _ in
        guard let self else { return }
        let next = Self.colorScheme(for: app.effectiveAppearance)
        guard next != self.lastColorScheme else { return }
        self.lastColorScheme = next
        self.emit(next)
      }
    }
  }

  deinit {
    observation?.invalidate()
  }

  func getColorScheme() throws -> ColorSchemeName {
    guard let app = NSApp else {
      throw RuntimeError("The color scheme is unknown until NSApplication is initialized.")
    }
    return Self.colorScheme(for: app.effectiveAppearance)
  }

  func addOnColorSchemeChangedListener(
    listener: any Callback<ColorSchemeName, Void>
  ) throws -> ListenerSubscription {
    let id = UUID()
    listeners[id] = { colorScheme in
      do {
        try listener.callSync(colorScheme)
      } catch {
        UIErrorHandler.report(error)
      }
    }
    return ListenerSubscription(remove: .native { [weak self] in
      self?.listeners.removeValue(forKey: id)
    })
  }

  func setColorScheme(colorScheme: ColorSchemeOverride) throws {
    guard let app = NSApp else {
      throw RuntimeError("Cannot set color scheme before NSApplication is initialized.")
    }
    switch colorScheme {
    case .light:
      app.appearance = NSAppearance(named: .aqua)
    case .dark:
      app.appearance = NSAppearance(named: .darkAqua)
    case .auto:
      app.appearance = nil
    }
  }

  private func emit(_ colorScheme: ColorSchemeName) {
    let currentListeners = Array(listeners.values)
    for listener in currentListeners {
      listener(colorScheme)
    }
  }

  private static func colorScheme(for appearance: NSAppearance) -> ColorSchemeName {
    return appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? .dark : .light
  }
}
