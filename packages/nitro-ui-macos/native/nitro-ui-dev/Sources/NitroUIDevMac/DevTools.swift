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

/// Opaque adaptive AppKit surface that resolves semantic colors against the active Light or Dark appearance.
final class DevSurfaceView: NSView {
  private let fillColor: NSColor
  private let strokeColor: NSColor?
  private let borderWidth: CGFloat
  private let cornerRadius: CGFloat

  init(
    frame: NSRect = .zero,
    fillColor: NSColor = .windowBackgroundColor,
    borderColor: NSColor? = nil,
    borderWidth: CGFloat = 0,
    cornerRadius: CGFloat = 0
  ) {
    self.fillColor = fillColor
    self.strokeColor = borderColor
    self.borderWidth = borderWidth
    self.cornerRadius = cornerRadius
    super.init(frame: frame)
    wantsLayer = true
    refreshAppearanceColors()
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  override var isOpaque: Bool {
    cornerRadius == 0
  }

  override func draw(_ dirtyRect: NSRect) {
    effectiveAppearance.performAsCurrentDrawingAppearance {
      let path = cornerRadius > 0
        ? NSBezierPath(roundedRect: bounds, xRadius: cornerRadius, yRadius: cornerRadius)
        : NSBezierPath(rect: bounds)
      fillColor.setFill()
      path.fill()
      if let strokeColor, borderWidth > 0 {
        let inset = borderWidth / 2
        let strokeRect = bounds.insetBy(dx: inset, dy: inset)
        let strokePath = cornerRadius > 0
          ? NSBezierPath(roundedRect: strokeRect, xRadius: max(0, cornerRadius - inset), yRadius: max(0, cornerRadius - inset))
          : NSBezierPath(rect: strokeRect)
        strokeColor.setStroke()
        strokePath.lineWidth = borderWidth
        strokePath.stroke()
      }
    }
  }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    refreshAppearanceColors()
  }

  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    refreshAppearanceColors()
    needsDisplay = true
  }

  private func refreshAppearanceColors() {
    effectiveAppearance.performAsCurrentDrawingAppearance {
      layer?.backgroundColor = fillColor.cgColor
      layer?.cornerRadius = cornerRadius
      layer?.masksToBounds = cornerRadius > 0
      layer?.borderWidth = borderWidth
      layer?.borderColor = strokeColor?.cgColor
    }
  }
}

/// Debug-only hooks for capturing dev overlay panels in Light and Dark appearances.
@MainActor
public enum NitroDevUIPreview {
  public static func showLauncher(errorMessage: String? = nil, url: String = "http://localhost:8081") -> NSWindow? {
    Launcher.shared.showWithError(
      errorMessage ?? "Could not connect to \(url): Could not connect to the server.",
      attemptedURL: url,
      onOpen: { _, _ in }
    )
    return NSApp.windows.first { $0.isVisible && $0.title.contains("Dev Server") }
  }

  public static func hideLauncher() {
    Launcher.shared.hide()
  }

  public static func showDevMenu(connected: Bool = true) -> NSWindow? {
    DevMenu.shared.isConnected = connected
    DevMenu.shared.show()
    return NSApp.windows.first { $0.isVisible && $0.title.contains("Dev Menu") }
  }

  public static func hideDevMenu() {
    DevMenu.shared.hide()
  }

  public static func showToast(message: String = "Disconnected from dev server", symbol: String = "wifi.slash") -> NSWindow? {
    Toast.shared.show(message, symbol: symbol, onPress: nil)
    return Toast.shared.activePanel
  }

  public static func hideToast() {
    Toast.shared.hide()
  }

  public static func showLoadingOverlay(refreshing: Bool = false) -> NSWindow? {
    ReloadAnimation.shared.show(mode: refreshing ? .refresh : .reload)
    return ReloadAnimation.shared.activePanel
  }

  public static func hideLoadingOverlay() {
    ReloadAnimation.shared.hide()
  }
}
#endif
