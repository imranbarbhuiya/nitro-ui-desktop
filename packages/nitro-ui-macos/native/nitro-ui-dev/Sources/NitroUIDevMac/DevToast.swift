#if DEBUG
import AppKit

/// Small floating status pill shown at the top of the app window (for example when the bundler disconnects).
@MainActor
final class Toast: NSObject {
  static let shared = Toast()

  private var panel: NSPanel?
  private var onPress: (() -> Void)?

  private override init() {
    super.init()
  }

  func show(_ message: String, symbol: String, onPress: (() -> Void)?) {
    hide()
    self.onPress = onPress

    let panel = NSPanel(
      contentRect: NSRect(x: 0, y: 0, width: 260, height: 34),
      styleMask: [.borderless, .nonactivatingPanel],
      backing: .buffered,
      defer: false
    )
    panel.isOpaque = false
    panel.backgroundColor = .clear
    panel.level = .floating
    panel.hasShadow = true

    let effect = NSVisualEffectView(frame: NSRect(x: 0, y: 0, width: 260, height: 34))
    effect.material = .hudWindow
    effect.blendingMode = .behindWindow
    effect.state = .active
    effect.wantsLayer = true
    effect.layer?.cornerRadius = 17
    effect.layer?.masksToBounds = true
    panel.contentView = effect

    let button = NSButton(title: message, target: self, action: #selector(pressed))
    button.isBordered = false
    button.font = .systemFont(ofSize: 12, weight: .medium)
    if let image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil) {
      button.image = image
      button.imagePosition = .imageLeading
    }
    button.translatesAutoresizingMaskIntoConstraints = false
    effect.addSubview(button)
    NSLayoutConstraint.activate([
      button.centerXAnchor.constraint(equalTo: effect.centerXAnchor),
      button.centerYAnchor.constraint(equalTo: effect.centerYAnchor),
    ])

    if let host = DevTools.hostWindow {
      let frame = host.frame
      panel.setFrameOrigin(NSPoint(x: frame.midX - 130, y: frame.maxY - 68))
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
