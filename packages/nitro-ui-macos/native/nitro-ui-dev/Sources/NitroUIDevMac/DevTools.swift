#if DEBUG
import AppKit

/// Shared AppKit references for the macOS development tools.
@MainActor
enum DevTools {
  static weak var appWindow: NSWindow?

  static var hostWindow: NSWindow? {
    if let appWindow, appWindow.isVisible {
      return appWindow
    }
    return appWindow ?? NSApp.keyWindow ?? NSApp.mainWindow ?? NSApp.windows.first(where: { $0.isVisible })
  }

  static var appName: String {
    Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String
      ?? Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String
      ?? "NitroUI"
  }
}
#endif
