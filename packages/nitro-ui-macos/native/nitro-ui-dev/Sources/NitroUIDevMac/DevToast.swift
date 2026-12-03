#if DEBUG
import AppKit

/// Small floating status pill shown at the top of the app window (for example when the bundler disconnects).
@MainActor
final class Toast: NSObject {
  static let shared = Toast()

  private var panel: NSPanel?
  private var onPress: (() -> Void)?
  var activePanel: NSPanel? { panel }

  private override init() {
    super.init()
  }

  func show(_ message: String, symbol: String, onPress: (() -> Void)?) {
    hide()
    self.onPress = onPress

    let panel = NSPanel(
      contentRect: NSRect(x: 0, y: 0, width: 280, height: 36),
      styleMask: [.borderless, .nonactivatingPanel],
      backing: .buffered,
      defer: false
    )
    panel.isOpaque = false
    panel.backgroundColor = .clear
    panel.level = .floating
    panel.hasShadow = true

    let surface = DevSurfaceView(
      frame: NSRect(x: 0, y: 0, width: 280, height: 36),
      fillColor: .controlBackgroundColor,
      borderColor: .separatorColor,
      borderWidth: 1,
      cornerRadius: 18
    )
    panel.contentView = surface

    let button = NSButton(title: message, target: self, action: #selector(pressed))
    button.isBordered = false
    button.contentTintColor = .labelColor
    button.attributedTitle = NSAttributedString(
      string: message,
      attributes: [
        .font: NSFont.systemFont(ofSize: 12, weight: .medium),
        .foregroundColor: NSColor.labelColor,
      ]
    )
    if let image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil) {
      image.isTemplate = true
      button.image = image
      button.imagePosition = .imageLeading
    }
    button.translatesAutoresizingMaskIntoConstraints = false
    surface.addSubview(button)
    NSLayoutConstraint.activate([
      button.centerXAnchor.constraint(equalTo: surface.centerXAnchor),
      button.centerYAnchor.constraint(equalTo: surface.centerYAnchor),
    ])

    if let host = DevTools.hostWindow {
      let frame = host.frame
      panel.setFrameOrigin(NSPoint(x: frame.midX - 140, y: frame.maxY - 68))
    } else {
      panel.center()
    }
    panel.orderFront(nil)
    self.panel = panel
  }

  func hide() {
    onPress = nil
    panel?.orderOut(nil)
    panel = nil
  }

  @objc private func pressed() {
    let handler = onPress
    hide()
    handler?()
  }
}
#endif
