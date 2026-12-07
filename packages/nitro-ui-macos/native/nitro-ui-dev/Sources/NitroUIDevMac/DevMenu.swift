#if DEBUG
import AppKit

/// Native AppKit developer menu toggled via Cmd+D or the dev server terminal (`m`).
@MainActor
final class DevMenu: NSObject, NSWindowDelegate {
  static let shared = DevMenu()

  var onSwitchServer: (() -> Void)?
  var isConnected = false {
    didSet { updateStatus() }
  }
  var isVisible: Bool { panel?.isVisible == true }

  private var panel: NSPanel?
  private var statusLabel: NSTextField?
  private var serverLabel: NSTextField?
  private var copyServerButton: NSButton?

  private override init() {
    super.init()
  }

  func toggle() {
    if isVisible {
      hide()
    } else {
      show()
    }
  }

  func show() {
    if let existing = panel {
      updateStatus()
      positionPanel(existing)
      existing.makeKeyAndOrderFront(nil)
      return
    }

    let panel = NSPanel(
      contentRect: NSRect(x: 0, y: 0, width: 320, height: 232),
      styleMask: [.titled, .closable, .utilityWindow, .nonactivatingPanel],
      backing: .buffered,
      defer: false
    )
    panel.title = "\(DevTools.appName) Dev Menu"
    panel.backgroundColor = .windowBackgroundColor
    panel.isFloatingPanel = true
    panel.level = .floating
    panel.isReleasedWhenClosed = false
    panel.delegate = self

    let surface = DevSurfaceView(
      frame: NSRect(x: 0, y: 0, width: 320, height: 232),
      fillColor: .windowBackgroundColor
    )
    panel.contentView = surface

    let stack = NSStackView()
    stack.orientation = .vertical
    stack.alignment = .leading
    stack.spacing = 10
    stack.edgeInsets = NSEdgeInsets(top: 16, left: 16, bottom: 16, right: 16)
    stack.translatesAutoresizingMaskIntoConstraints = false
    surface.addSubview(stack)
    NSLayoutConstraint.activate([
      stack.topAnchor.constraint(equalTo: surface.topAnchor),
      stack.leadingAnchor.constraint(equalTo: surface.leadingAnchor),
      stack.trailingAnchor.constraint(equalTo: surface.trailingAnchor),
      stack.bottomAnchor.constraint(equalTo: surface.bottomAnchor),
    ])

    let status = NSTextField(labelWithString: "")
    status.font = .systemFont(ofSize: 12, weight: .medium)
    statusLabel = status
    stack.addArrangedSubview(status)

    let server = NSTextField(labelWithString: "")
    server.font = .monospacedSystemFont(ofSize: 11, weight: .regular)
    server.textColor = .secondaryLabelColor
    server.lineBreakMode = .byTruncatingMiddle
    serverLabel = server
    stack.addArrangedSubview(server)

    let separator = NSBox()
    separator.boxType = .separator
    stack.addArrangedSubview(separator)
    separator.widthAnchor.constraint(equalTo: stack.widthAnchor, constant: -32).isActive = true

    let reloadButton = NSButton(title: "Reload App (⌘R)", target: self, action: #selector(reloadClicked))
    reloadButton.bezelStyle = .rounded
    reloadButton.keyEquivalent = "r"
    reloadButton.keyEquivalentModifierMask = [.command]
    stack.addArrangedSubview(reloadButton)
    reloadButton.widthAnchor.constraint(equalTo: stack.widthAnchor, constant: -32).isActive = true

    let switchButton = NSButton(title: "Change Dev Server…", target: self, action: #selector(switchServerClicked))
    switchButton.bezelStyle = .rounded
    stack.addArrangedSubview(switchButton)
    switchButton.widthAnchor.constraint(equalTo: stack.widthAnchor, constant: -32).isActive = true

    let copyButton = NSButton(title: "Copy Server URL", target: self, action: #selector(copyServerURLClicked))
    copyButton.bezelStyle = .rounded
    copyServerButton = copyButton
    stack.addArrangedSubview(copyButton)
    copyButton.widthAnchor.constraint(equalTo: stack.widthAnchor, constant: -32).isActive = true

    let closeButton = NSButton(title: "Close", target: self, action: #selector(closeClicked))
    closeButton.bezelStyle = .rounded
    closeButton.keyEquivalent = "\u{1b}"
    stack.addArrangedSubview(closeButton)
    closeButton.widthAnchor.constraint(equalTo: stack.widthAnchor, constant: -32).isActive = true

    self.panel = panel
    updateStatus()
    positionPanel(panel)
    panel.makeKeyAndOrderFront(nil)
    ErrorSheet.shared.updateNotification()
  }

  func hide() {
    panel?.orderOut(nil)
    clearPanel()
  }

  func windowWillClose(_ notification: Notification) {
    clearPanel()
  }

  private func clearPanel() {
    panel = nil
    statusLabel = nil
    serverLabel = nil
    copyServerButton = nil
    ErrorSheet.shared.updateNotification()
  }

  private func updateStatus() {
    let dot = isConnected ? "● Connected" : "○ Disconnected"
    statusLabel?.stringValue = dot
    statusLabel?.textColor = isConnected ? .systemGreen : .systemOrange
    let serverURL = DevSession.shared.session?.serverURL
    serverLabel?.stringValue = serverURL ?? "No dev server"
    copyServerButton?.isEnabled = serverURL != nil
  }

  private func positionPanel(_ panel: NSPanel) {
    if let host = DevTools.hostWindow {
      let hostFrame = host.frame
      let size = panel.frame.size
      let origin = NSPoint(
        x: hostFrame.midX - size.width / 2,
        y: hostFrame.midY - size.height / 2
      )
      panel.setFrameOrigin(origin)
    } else {
      panel.center()
    }
  }

  @objc private func reloadClicked() {
    hide()
    DevSession.shared.triggerReload()
  }

  @objc private func switchServerClicked() {
    let handler = onSwitchServer
    hide()
    if let handler {
      handler()
    } else {
      Launcher.shared.show(onOpen: { url, saved in
        DevSession.shared.pendingServer = (url, saved)
        DevSession.shared.triggerReload()
      }, onClose: nil)
    }
  }

  @objc private func copyServerURLClicked() {
    guard let serverURL = DevSession.shared.session?.serverURL else { return }
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(serverURL, forType: .string)
    hide()
    Toast.shared.show("Copied \(serverURL)", symbol: "doc.on.doc", onPress: nil)
    let panel = Toast.shared.activePanel
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
      // Hide only this toast, not one shown since.
      guard let panel, Toast.shared.activePanel === panel else { return }
      Toast.shared.hide()
    }
  }

  @objc private func closeClicked() {
    hide()
  }
}
#endif
