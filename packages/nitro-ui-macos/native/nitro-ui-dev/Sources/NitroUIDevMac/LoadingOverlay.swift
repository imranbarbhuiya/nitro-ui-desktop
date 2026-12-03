#if DEBUG
import AppKit

/// Native AppKit loading/refreshing HUD shown while fetching bundles or applying Fast Refresh updates.
@MainActor
final class ReloadAnimation {
  enum Mode {
    case reload
    case refresh

    var label: String {
      switch self {
      case .reload: return "Loading bundle…"
      case .refresh: return "Refreshing…"
      }
    }
  }

  static let shared = ReloadAnimation()

  private var panel: NSPanel?
  private var statusLabel: NSTextField?
  private var spinner: NSProgressIndicator?

  private init() {}

  func show(mode: Mode) {
    DevSession.shared.isReloading = (mode == .reload)
    if let panel {
      statusLabel?.stringValue = mode.label
      position(panel)
      panel.orderFront(nil)
      return
    }

    let panel = NSPanel(
      contentRect: NSRect(x: 0, y: 0, width: 190, height: 42),
      styleMask: [.borderless, .nonactivatingPanel],
      backing: .buffered,
      defer: false
    )
    panel.isOpaque = false
    panel.backgroundColor = .clear
    panel.level = .floating
    panel.hasShadow = true

    let effect = NSVisualEffectView(frame: NSRect(x: 0, y: 0, width: 190, height: 42))
    effect.material = .hudWindow
    effect.blendingMode = .behindWindow
    effect.state = .active
    effect.wantsLayer = true
    effect.layer?.cornerRadius = 10
    effect.layer?.masksToBounds = true
    panel.contentView = effect

    let indicator = NSProgressIndicator()
    indicator.style = .spinning
    indicator.controlSize = .small
    indicator.startAnimation(nil)

    let label = NSTextField(labelWithString: mode.label)
    label.font = .systemFont(ofSize: 12.5, weight: .medium)
    label.textColor = .labelColor

    let row = NSStackView(views: [indicator, label])
    row.orientation = .horizontal
    row.alignment = .centerY
    row.spacing = 8
    row.edgeInsets = NSEdgeInsets(top: 8, left: 14, bottom: 8, right: 14)
    row.translatesAutoresizingMaskIntoConstraints = false
    effect.addSubview(row)
    NSLayoutConstraint.activate([
      row.centerXAnchor.constraint(equalTo: effect.centerXAnchor),
      row.centerYAnchor.constraint(equalTo: effect.centerYAnchor),
    ])

    self.panel = panel
    self.statusLabel = label
    self.spinner = indicator
    position(panel)
    panel.orderFront(nil)
  }

  func hide() {
    DevSession.shared.isReloading = false
    spinner?.stopAnimation(nil)
    panel?.orderOut(nil)
    panel = nil
    statusLabel = nil
    spinner = nil
  }

  private func position(_ panel: NSPanel) {
    if let host = DevTools.hostWindow {
      let frame = host.frame
      let size = panel.frame.size
      panel.setFrameOrigin(NSPoint(x: frame.midX - size.width / 2, y: frame.maxY - size.height - 44))
    } else {
      panel.center()
    }
  }
}
#endif
