#if DEBUG
import AppKit

/// Native AppKit window for connecting to a NitroUI dev server, retrying, or opening a cached bundle.
@MainActor
final class LauncherWindowController: NSWindowController, NSWindowDelegate {
  private let urlField = NSTextField()
  private let errorLabel = NSTextField(wrappingLabelWithString: "")
  private let serversStack = NSStackView()
  private let savedStack = NSStackView()
  private let browser = DevServerBrowser()
  private let onConnect: (String, Bool) -> Void
  private var onClose: (() -> Void)?
  private var isClosing = false
  private let savedBundles: [SavedBundles.Entry]
  private var discoveredServers: [DevServerBrowser.Server] = []

  init(
    initialURL: String,
    errorMessage: String?,
    savedBundles: [SavedBundles.Entry],
    onConnect: @escaping (String, Bool) -> Void,
    onClose: (() -> Void)?
  ) {
    self.savedBundles = savedBundles
    self.onConnect = onConnect
    self.onClose = onClose

    let style: NSWindow.StyleMask = onClose != nil ? [.titled, .closable] : [.titled, .miniaturizable]
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 460, height: 340),
      styleMask: style,
      backing: .buffered,
      defer: false
    )
    window.title = "\(DevTools.appName) — Dev Server"
    window.backgroundColor = .windowBackgroundColor
    window.isReleasedWhenClosed = false
    let surface = DevSurfaceView(
      frame: NSRect(x: 0, y: 0, width: 460, height: 340),
      fillColor: .windowBackgroundColor
    )
    window.contentView = surface
    super.init(window: window)
    window.delegate = self

    buildUI(initialURL: initialURL, errorMessage: errorMessage)
    browser.onChange = { [weak self] servers in
      self?.discoveredServers = servers
      self?.reloadServersList()
    }
    browser.start()
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  /// Closes the window without reporting it as a user cancel.
  func dismiss() {
    onClose = nil
    browser.stop()
    guard isClosing == false else { return }
    close()
  }

  func windowWillClose(_ notification: Notification) {
    isClosing = true
    browser.stop()
    let handler = onClose
    onClose = nil
    handler?()
  }

  private func buildUI(initialURL: String, errorMessage: String?) {
    guard let contentView = window?.contentView else { return }

    let root = NSStackView()
    root.orientation = .vertical
    root.alignment = .leading
    root.spacing = 14
    root.edgeInsets = NSEdgeInsets(top: 20, left: 20, bottom: 20, right: 20)
    root.translatesAutoresizingMaskIntoConstraints = false
    contentView.addSubview(root)

    NSLayoutConstraint.activate([
      root.topAnchor.constraint(equalTo: contentView.topAnchor),
      root.leadingAnchor.constraint(equalTo: contentView.leadingAnchor),
      root.trailingAnchor.constraint(equalTo: contentView.trailingAnchor),
      root.bottomAnchor.constraint(lessThanOrEqualTo: contentView.bottomAnchor),
    ])

    let heading = NSTextField(labelWithString: "Connect to NitroUI Dev Server")
    heading.font = .systemFont(ofSize: 16, weight: .semibold)
    root.addArrangedSubview(heading)

    if let errorMessage, errorMessage.isEmpty == false {
      errorLabel.stringValue = errorMessage
      errorLabel.font = .systemFont(ofSize: 12)
      errorLabel.textColor = .systemRed
      errorLabel.maximumNumberOfLines = 4
      root.addArrangedSubview(errorLabel)
      errorLabel.widthAnchor.constraint(equalTo: root.widthAnchor, constant: -40).isActive = true

      let hint = NSTextField(wrappingLabelWithString: "Start the dev server in your app directory with `bun run macos:start`, then click Retry.")
      hint.font = .systemFont(ofSize: 11.5)
      hint.textColor = .secondaryLabelColor
      root.addArrangedSubview(hint)
      hint.widthAnchor.constraint(equalTo: root.widthAnchor, constant: -40).isActive = true
    }

    let urlRow = NSStackView()
    urlRow.orientation = .horizontal
    urlRow.spacing = 8
    urlRow.alignment = .centerY
    urlField.stringValue = initialURL
    urlField.placeholderString = "http://localhost:8081"
    urlField.bezelStyle = .roundedBezel
    urlField.target = self
    urlField.action = #selector(connectClicked)
    urlField.setContentHuggingPriority(.defaultLow, for: .horizontal)

    let connectButton = NSButton(
      title: errorMessage != nil ? "Retry" : "Connect",
      target: self,
      action: #selector(connectClicked)
    )
    connectButton.bezelStyle = .rounded
    connectButton.keyEquivalent = "\r"

    urlRow.addArrangedSubview(urlField)
    urlRow.addArrangedSubview(connectButton)
    root.addArrangedSubview(urlRow)
    urlRow.widthAnchor.constraint(equalTo: root.widthAnchor, constant: -40).isActive = true

    let serversHeader = NSTextField(labelWithString: "DISCOVERED SERVERS")
    serversHeader.font = .systemFont(ofSize: 10.5, weight: .semibold)
    serversHeader.textColor = .secondaryLabelColor
    root.addArrangedSubview(serversHeader)

    serversStack.orientation = .vertical
    serversStack.alignment = .leading
    serversStack.spacing = 6
    root.addArrangedSubview(serversStack)
    serversStack.widthAnchor.constraint(equalTo: root.widthAnchor, constant: -40).isActive = true
    reloadServersList()

    if savedBundles.isEmpty == false {
      let savedHeader = NSTextField(labelWithString: "CACHED BUNDLES")
      savedHeader.font = .systemFont(ofSize: 10.5, weight: .semibold)
      savedHeader.textColor = .secondaryLabelColor
      root.addArrangedSubview(savedHeader)

      savedStack.orientation = .vertical
      savedStack.alignment = .leading
      savedStack.spacing = 6
      root.addArrangedSubview(savedStack)
      savedStack.widthAnchor.constraint(equalTo: root.widthAnchor, constant: -40).isActive = true
      reloadSavedList()
    }

    // Without a cancel handler there is no app to go back to, so the way out is quitting.
    let exitButton = onClose != nil
      ? NSButton(title: "Cancel", target: self, action: #selector(cancelClicked))
      : NSButton(title: "Quit \(DevTools.appName)", target: NSApp, action: #selector(NSApplication.terminate(_:)))
    exitButton.bezelStyle = .rounded
    exitButton.keyEquivalent = "\u{1b}"
    root.addArrangedSubview(exitButton)
  }

  private func reloadServersList() {
    for view in serversStack.arrangedSubviews {
      serversStack.removeArrangedSubview(view)
      view.removeFromSuperview()
    }
    if discoveredServers.isEmpty {
      let empty = NSTextField(labelWithString: "Searching for local NitroUI servers…")
      empty.font = .systemFont(ofSize: 12)
      empty.textColor = .tertiaryLabelColor
      serversStack.addArrangedSubview(empty)
      return
    }
    for (index, server) in discoveredServers.enumerated() {
      let button = NSButton(title: "\(server.name) (\(server.url))", target: self, action: #selector(serverClicked(_:)))
      button.bezelStyle = .rounded
      button.tag = index
      serversStack.addArrangedSubview(button)
    }
  }

  private func reloadSavedList() {
    for view in savedStack.arrangedSubviews {
      savedStack.removeArrangedSubview(view)
      view.removeFromSuperview()
    }
    for (index, entry) in savedBundles.prefix(4).enumerated() {
      let button = NSButton(title: "Open cached: \(entry.serverURL)", target: self, action: #selector(savedClicked(_:)))
      button.bezelStyle = .rounded
      button.tag = index
      savedStack.addArrangedSubview(button)
    }
  }

  @objc private func connectClicked() {
    onConnect(urlField.stringValue, false)
  }

  @objc private func serverClicked(_ sender: NSButton) {
    guard discoveredServers.indices.contains(sender.tag) else { return }
    let url = discoveredServers[sender.tag].url
    urlField.stringValue = url
    onConnect(url, false)
  }

  @objc private func savedClicked(_ sender: NSButton) {
    guard savedBundles.indices.contains(sender.tag) else { return }
    onConnect(savedBundles[sender.tag].serverURL, true)
  }

  @objc private func cancelClicked() {
    close()
  }
}
#endif
