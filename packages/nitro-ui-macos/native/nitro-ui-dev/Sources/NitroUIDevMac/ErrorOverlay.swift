#if DEBUG
import AppKit
import Foundation

/// Native AppKit error overlay manager for Debug runtime errors, build errors, and warnings.
@MainActor
final class ErrorSheet: NSObject {
  static let shared = ErrorSheet()

  var serverURL: URL?
  var onReload: (() -> Void)?

  private var reports: [ErrorReport] = []
  private var buildError: ErrorReport?
  private var selectedIndex = 0
  private var sheetRequested = false
  private var requests: [UUID: Task<Void, Never>] = [:]
  private var windowController: ErrorOverlayWindowController?
  private var warningBanner: WarningBannerController?

  var isOverlayVisible: Bool { windowController?.window?.isVisible == true }
  var shownReport: ErrorReport? {
    if let buildError { return buildError }
    guard reports.indices.contains(selectedIndex) else { return nil }
    return reports[selectedIndex]
  }

  private override init() {
    super.init()
  }

  func show(_ message: String, title: String) {
    ReloadAnimation.shared.hide()
    let id: UUID
    let needsSymbolication: Bool
    if let existing = reports.firstIndex(where: { $0.message == message && $0.title == title }) {
      reports[existing].occurrences += 1
      selectedIndex = existing
      id = reports[existing].id
      needsSymbolication = !reports[existing].isSymbolicationRequested
    } else {
      let report = ErrorReport(message: message, title: title)
      id = report.id
      reports.append(report)
      selectedIndex = reports.count - 1
      needsSymbolication = true
    }

    let isWarning = title.hasSuffix("Warning")
    if isWarning == false {
      sheetRequested = true
    }
    refreshUI()
    if needsSymbolication {
      symbolicate(id, message)
    }
  }

  func showLoadError(_ message: String, title: String) {
    show(message, title: title)
    sheetRequested = true
    present()
  }

  func showBuildError(_ message: String, title: String) {
    ReloadAnimation.shared.hide()
    let report = ErrorReport(message: message, title: title)
    buildError = report
    refreshUI()
    symbolicate(report.id, message) { [weak self] in
      self?.present()
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak self] in
      self?.present()
    }
  }

  func hideBuildError() {
    guard buildError != nil else { return }
    buildError = nil
    if sheetRequested, reports.isEmpty == false {
      refreshUI()
      present()
    } else {
      dismiss()
    }
  }

  func hide() {
    requests.values.forEach { $0.cancel() }
    requests.removeAll()
    reports.removeAll()
    buildError = nil
    selectedIndex = 0
    dismiss()
  }

  func present() {
    updateNotification()
    guard (sheetRequested || buildError != nil), DevSession.shared.isReloading == false else { return }
    guard shownReport != nil else { return }

    if windowController == nil {
      let controller = ErrorOverlayWindowController(
        onReload: { [weak self] in
          self?.triggerReload()
        },
        onDismiss: { [weak self] in
          self?.dismiss()
        },
        onNavigate: { [weak self] delta in
          self?.navigate(by: delta)
        }
      )
      windowController = controller
    }
    refreshUI()
    windowController?.present(relativeTo: DevTools.hostWindow)
    warningBanner?.hide()
  }

  func updateNotification() {
    let warningCount = reports.filter(\.isWarning).count
    let errorCount = reports.count - warningCount
    guard Launcher.shared.isVisible == false,
          DevMenu.shared.isVisible == false,
          sheetRequested == false,
          windowController == nil,
          buildError == nil,
          errorCount + warningCount > 0 else {
      warningBanner?.hide()
      return
    }
    if warningBanner == nil {
      warningBanner = WarningBannerController { [weak self] in
        self?.sheetRequested = true
        self?.present()
      }
    }
    warningBanner?.show(errors: errorCount, warnings: warningCount)
  }

  private func triggerReload() {
    if let onReload {
      onReload()
    } else {
      DevSession.shared.triggerReload()
    }
  }

  private func navigate(by delta: Int) {
    guard buildError == nil, reports.isEmpty == false else { return }
    let next = selectedIndex + delta
    if reports.indices.contains(next) {
      selectedIndex = next
      refreshUI()
    }
  }

  private func dismiss() {
    sheetRequested = false
    windowController?.close()
    windowController = nil
    updateNotification()
  }

  private func refreshUI() {
    if let report = shownReport {
      windowController?.render(
        report: report,
        index: buildError != nil ? 0 : selectedIndex,
        total: buildError != nil ? 1 : reports.count,
        isBlockingBuildError: buildError != nil
      )
    }
    if sheetRequested || buildError != nil {
      if windowController == nil, DevSession.shared.isReloading == false {
        present()
      }
    } else {
      updateNotification()
    }
  }

  private func symbolicate(_ id: UUID, _ message: String, then done: @escaping () -> Void = {}) {
    guard let serverURL else { return done() }
    guard requests[id] == nil else { return }
    if let index = reports.firstIndex(where: { $0.id == id }) {
      reports[index].isSymbolicationRequested = true
    }
    requests[id] = Task { [weak self] in
      defer {
        self?.requests[id] = nil
        done()
      }
      do {
        var request = URLRequest(url: serverURL.appendingPathComponent("symbolicate"))
        request.httpMethod = "POST"
        request.httpBody = Data(message.utf8)
        request.setValue("text/plain; charset=utf-8", forHTTPHeaderField: "Content-Type")
        let (data, response) = try await URLSession.shared.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200, Task.isCancelled == false else { return }
        let result = try JSONDecoder().decode(ErrorSymbolication.self, from: data)
        self?.applySymbolication(id, result: result)
      } catch {
        // Keep the unsymbolicated error visible when the server cannot symbolicate it.
      }
    }
  }

  private func applySymbolication(_ id: UUID, result: ErrorSymbolication) {
    if buildError?.id == id {
      buildError?.apply(result)
      refreshUI()
      return
    }
    if let idx = reports.firstIndex(where: { $0.id == id }) {
      reports[idx].apply(result)
      refreshUI()
    }
  }
}

/// Native AppKit window rendering an error report with syntax-highlighted source excerpt and clickable stack frames.
@MainActor
private final class ErrorOverlayWindowController: NSWindowController, NSWindowDelegate {
  private let badgeLabel = NSTextField(labelWithString: "")
  private let counterLabel = NSTextField(labelWithString: "")
  private let prevButton = NSButton(title: "‹", target: nil, action: nil)
  private let nextButton = NSButton(title: "›", target: nil, action: nil)
  private let contentStack = NSStackView()
  private let dismissButton = NSButton(title: "Dismiss", target: nil, action: nil)
  private let showInternalCheckbox = NSButton(checkboxWithTitle: "Show internal frames", target: nil, action: nil)

  private let onReload: () -> Void
  private let onDismiss: () -> Void
  private let onNavigate: (Int) -> Void
  private var currentReport: ErrorReport?
  private let copyButton = NSButton(title: "Copy Error", target: nil, action: nil)
  /// Counts copies, so only the latest one restores the button's title.
  private var copyGeneration = 0
  private var currentIndex = 0
  private var currentTotal = 1
  private var isBlocking = false
  private var frameLocations: [String] = []
  private var sourceLocation: String?

  init(
    onReload: @escaping () -> Void,
    onDismiss: @escaping () -> Void,
    onNavigate: @escaping (Int) -> Void
  ) {
    self.onReload = onReload
    self.onDismiss = onDismiss
    self.onNavigate = onNavigate

    let panel = NSPanel(
      contentRect: NSRect(x: 0, y: 0, width: 680, height: 520),
      styleMask: [.titled, .closable, .resizable],
      backing: .buffered,
      defer: false
    )
    panel.title = "\(DevTools.appName) — Runtime Error"
    panel.minSize = NSSize(width: 480, height: 340)
    panel.level = .floating
    panel.isReleasedWhenClosed = false
    super.init(window: panel)
    panel.delegate = self

    buildUI()
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  func present(relativeTo hostWindow: NSWindow?) {
    guard let panel = window else { return }
    if panel.isVisible == false {
      if let hostWindow {
        let host = hostWindow.frame
        let size = panel.frame.size
        panel.setFrameOrigin(NSPoint(x: host.midX - size.width / 2, y: host.midY - size.height / 2))
      } else {
        panel.center()
      }
    }
    panel.makeKeyAndOrderFront(nil)
  }

  func windowShouldClose(_ sender: NSWindow) -> Bool {
    if isBlocking { return false }
    onDismiss()
    return true
  }

  func render(report: ErrorReport, index: Int, total: Int, isBlockingBuildError: Bool) {
    if currentReport?.id != report.id {
      // The confirmation belongs to the error that was copied, not to the next one shown.
      resetCopyButton()
    }
    currentReport = report
    currentIndex = index
    currentTotal = total
    isBlocking = isBlockingBuildError

    window?.title = "\(DevTools.appName) — \(report.title)"
    let countSuffix = report.occurrences > 1 ? " (×\(report.occurrences))" : ""
    badgeLabel.stringValue = "\(report.title)\(countSuffix)"
    badgeLabel.textColor = report.accentColor

    let showPager = total > 1
    counterLabel.isHidden = !showPager
    prevButton.isHidden = !showPager
    nextButton.isHidden = !showPager
    counterLabel.stringValue = "\(index + 1) of \(total)"
    prevButton.isEnabled = index > 0
    nextButton.isEnabled = index < total - 1

    dismissButton.isHidden = isBlockingBuildError

    rebuildDetails(report)
  }

  private func buildUI() {
    guard let rootView = window?.contentView else { return }

    let container = NSView()
    container.translatesAutoresizingMaskIntoConstraints = false
    rootView.addSubview(container)
    NSLayoutConstraint.activate([
      container.topAnchor.constraint(equalTo: rootView.topAnchor),
      container.leadingAnchor.constraint(equalTo: rootView.leadingAnchor),
      container.trailingAnchor.constraint(equalTo: rootView.trailingAnchor),
      container.bottomAnchor.constraint(equalTo: rootView.bottomAnchor),
    ])

    // Header
    let header = NSVisualEffectView()
    header.material = .headerView
    header.blendingMode = .withinWindow
    header.translatesAutoresizingMaskIntoConstraints = false
    container.addSubview(header)

    badgeLabel.font = .systemFont(ofSize: 14, weight: .semibold)
    counterLabel.font = .monospacedDigitSystemFont(ofSize: 12, weight: .regular)
    counterLabel.textColor = .secondaryLabelColor

    prevButton.bezelStyle = .rounded
    prevButton.target = self
    prevButton.action = #selector(prevClicked)
    nextButton.bezelStyle = .rounded
    nextButton.target = self
    nextButton.action = #selector(nextClicked)

    let headerRow = NSStackView(views: [badgeLabel, NSView(), prevButton, counterLabel, nextButton])
    headerRow.orientation = .horizontal
    headerRow.alignment = .centerY
    headerRow.spacing = 8
    headerRow.edgeInsets = NSEdgeInsets(top: 10, left: 16, bottom: 10, right: 16)
    headerRow.translatesAutoresizingMaskIntoConstraints = false
    header.addSubview(headerRow)
    NSLayoutConstraint.activate([
      headerRow.topAnchor.constraint(equalTo: header.topAnchor),
      headerRow.leadingAnchor.constraint(equalTo: header.leadingAnchor),
      headerRow.trailingAnchor.constraint(equalTo: header.trailingAnchor),
      headerRow.bottomAnchor.constraint(equalTo: header.bottomAnchor),
    ])

    // Scrollable body
    let scrollView = NSScrollView()
    scrollView.hasVerticalScroller = true
    scrollView.drawsBackground = true
    scrollView.backgroundColor = .windowBackgroundColor
    scrollView.translatesAutoresizingMaskIntoConstraints = false
    container.addSubview(scrollView)

    let docView = FlippedDevView()
    docView.translatesAutoresizingMaskIntoConstraints = false
    scrollView.documentView = docView

    contentStack.orientation = .vertical
    contentStack.alignment = .leading
    contentStack.spacing = 12
    contentStack.edgeInsets = NSEdgeInsets(top: 14, left: 16, bottom: 16, right: 16)
    contentStack.translatesAutoresizingMaskIntoConstraints = false
    docView.addSubview(contentStack)

    NSLayoutConstraint.activate([
      docView.leadingAnchor.constraint(equalTo: scrollView.contentView.leadingAnchor),
      docView.trailingAnchor.constraint(equalTo: scrollView.contentView.trailingAnchor),
      docView.topAnchor.constraint(equalTo: scrollView.contentView.topAnchor),
      contentStack.topAnchor.constraint(equalTo: docView.topAnchor),
      contentStack.leadingAnchor.constraint(equalTo: docView.leadingAnchor),
      contentStack.trailingAnchor.constraint(equalTo: docView.trailingAnchor),
      contentStack.bottomAnchor.constraint(equalTo: docView.bottomAnchor),
    ])

    showInternalCheckbox.target = self
    showInternalCheckbox.action = #selector(toggleInternalFrames)
    showInternalCheckbox.controlSize = .small
    showInternalCheckbox.font = .systemFont(ofSize: 11.5)

    // Footer
    let footer = NSVisualEffectView()
    footer.material = .headerView
    footer.blendingMode = .withinWindow
    footer.translatesAutoresizingMaskIntoConstraints = false
    container.addSubview(footer)

    let reloadButton = NSButton(title: "Reload (⌘R)", target: self, action: #selector(reloadClicked))
    reloadButton.bezelStyle = .rounded
    reloadButton.keyEquivalent = "r"
    reloadButton.keyEquivalentModifierMask = [.command]

    copyButton.target = self
    copyButton.action = #selector(copyClicked)
    copyButton.bezelStyle = .rounded
    copyButton.imagePosition = .imageLeading

    dismissButton.bezelStyle = .rounded
    dismissButton.target = self
    dismissButton.action = #selector(dismissClicked)
    dismissButton.keyEquivalent = "\u{1b}"

    let footerRow = NSStackView(views: [reloadButton, copyButton, NSView(), dismissButton])
    footerRow.orientation = .horizontal
    footerRow.alignment = .centerY
    footerRow.spacing = 8
    footerRow.edgeInsets = NSEdgeInsets(top: 10, left: 16, bottom: 10, right: 16)
    footerRow.translatesAutoresizingMaskIntoConstraints = false
    footer.addSubview(footerRow)
    NSLayoutConstraint.activate([
      footerRow.topAnchor.constraint(equalTo: footer.topAnchor),
      footerRow.leadingAnchor.constraint(equalTo: footer.leadingAnchor),
      footerRow.trailingAnchor.constraint(equalTo: footer.trailingAnchor),
      footerRow.bottomAnchor.constraint(equalTo: footer.bottomAnchor),
    ])

    NSLayoutConstraint.activate([
      header.topAnchor.constraint(equalTo: container.topAnchor),
      header.leadingAnchor.constraint(equalTo: container.leadingAnchor),
      header.trailingAnchor.constraint(equalTo: container.trailingAnchor),

      scrollView.topAnchor.constraint(equalTo: header.bottomAnchor),
      scrollView.leadingAnchor.constraint(equalTo: container.leadingAnchor),
      scrollView.trailingAnchor.constraint(equalTo: container.trailingAnchor),
      scrollView.bottomAnchor.constraint(equalTo: footer.topAnchor),

      footer.leadingAnchor.constraint(equalTo: container.leadingAnchor),
      footer.trailingAnchor.constraint(equalTo: container.trailingAnchor),
      footer.bottomAnchor.constraint(equalTo: container.bottomAnchor),
    ])
  }

  private func rebuildDetails(_ report: ErrorReport) {
    for view in contentStack.arrangedSubviews {
      contentStack.removeArrangedSubview(view)
      view.removeFromSuperview()
    }
    frameLocations.removeAll()
    sourceLocation = report.source?.editorLocation

    let messageLabel = NSTextField(wrappingLabelWithString: report.summary.isEmpty ? report.displayMessage : report.summary)
    messageLabel.font = .monospacedSystemFont(ofSize: 12.5, weight: .medium)
    messageLabel.isSelectable = true
    contentStack.addArrangedSubview(messageLabel)
    messageLabel.widthAnchor.constraint(equalTo: contentStack.widthAnchor, constant: -32).isActive = true

    if let source = report.source {
      let card = makeSourceCard(source)
      contentStack.addArrangedSubview(card)
      card.widthAnchor.constraint(equalTo: contentStack.widthAnchor, constant: -32).isActive = true
    }

    if report.frames.isEmpty == false {
      let headerRow = NSStackView()
      headerRow.orientation = .horizontal
      headerRow.alignment = .centerY
      let stackTitle = NSTextField(labelWithString: "CALL STACK")
      stackTitle.font = .systemFont(ofSize: 10.5, weight: .semibold)
      stackTitle.textColor = .secondaryLabelColor
      headerRow.addArrangedSubview(stackTitle)
      headerRow.addArrangedSubview(NSView())
      if report.frames.contains(where: { $0.internal }) {
        headerRow.addArrangedSubview(showInternalCheckbox)
      }
      contentStack.addArrangedSubview(headerRow)
      headerRow.widthAnchor.constraint(equalTo: contentStack.widthAnchor, constant: -32).isActive = true

      let includeInternal = showInternalCheckbox.state == .on
      let visibleFrames = report.frames.filter { includeInternal || !$0.internal }
      let framesToShow = visibleFrames.isEmpty ? report.frames : visibleFrames
      for frame in framesToShow {
        let row = makeFrameRow(frame)
        contentStack.addArrangedSubview(row)
        row.widthAnchor.constraint(equalTo: contentStack.widthAnchor, constant: -32).isActive = true
      }
    }
  }

  private func makeSourceCard(_ source: ErrorSource) -> NSView {
    let box = NSBox()
    box.boxType = .custom
    box.cornerRadius = 8
    box.borderWidth = 1
    box.borderColor = .separatorColor
    box.fillColor = .textBackgroundColor
    box.titlePosition = .noTitle

    let cardStack = NSStackView()
    cardStack.orientation = .vertical
    cardStack.alignment = .leading
    cardStack.spacing = 8
    cardStack.edgeInsets = NSEdgeInsets(top: 10, left: 12, bottom: 10, right: 12)
    cardStack.translatesAutoresizingMaskIntoConstraints = false
    box.contentView?.addSubview(cardStack)
    if let boxContent = box.contentView {
      NSLayoutConstraint.activate([
        cardStack.topAnchor.constraint(equalTo: boxContent.topAnchor),
        cardStack.leadingAnchor.constraint(equalTo: boxContent.leadingAnchor),
        cardStack.trailingAnchor.constraint(equalTo: boxContent.trailingAnchor),
        cardStack.bottomAnchor.constraint(equalTo: boxContent.bottomAnchor),
      ])
    }

    let topBar = NSStackView()
    topBar.orientation = .horizontal
    topBar.alignment = .centerY
    let fileLabel = NSTextField(labelWithString: "\(source.fileName):\(source.line):\(source.column)")
    fileLabel.font = .monospacedSystemFont(ofSize: 11.5, weight: .semibold)
    fileLabel.textColor = .secondaryLabelColor
    topBar.addArrangedSubview(fileLabel)
    topBar.addArrangedSubview(NSView())
    if source.editorLocation != nil {
      let openButton = NSButton(title: "Open in Editor", target: self, action: #selector(openSourceInEditor))
      openButton.bezelStyle = .rounded
      openButton.controlSize = .small
      topBar.addArrangedSubview(openButton)
    }
    cardStack.addArrangedSubview(topBar)
    topBar.widthAnchor.constraint(equalTo: cardStack.widthAnchor, constant: -24).isActive = true

    let codeAttr = NSMutableAttributedString()
    let font = NSFont.monospacedSystemFont(ofSize: 12, weight: .regular)
    let gutterFont = NSFont.monospacedDigitSystemFont(ofSize: 11, weight: .regular)
    let rawLines = source.code.components(separatedBy: .newlines)
    let lineCount = max(rawLines.count, source.tokens.count)
    let maxNumberWidth = String(source.firstLine + max(0, lineCount - 1)).count

    for idx in 0..<lineCount {
      let lineNumber = source.firstLine + idx
      let isErrorLine = lineNumber == source.line
      let numberText = String(format: "%\(maxNumberWidth)d", lineNumber)
      let prefix = isErrorLine ? "› \(numberText) | " : "  \(numberText) | "
      let lineBg: NSColor = isErrorLine ? NSColor.systemRed.withAlphaComponent(0.14) : .clear

      codeAttr.append(NSAttributedString(string: prefix, attributes: [
        .font: gutterFont,
        .foregroundColor: isErrorLine ? NSColor.systemRed : NSColor.tertiaryLabelColor,
        .backgroundColor: lineBg,
      ]))

      if idx < source.tokens.count, source.tokens[idx].isEmpty == false {
        for token in source.tokens[idx] {
          codeAttr.append(NSAttributedString(string: token.text, attributes: [
            .font: font,
            .foregroundColor: token.color,
            .backgroundColor: lineBg,
          ]))
        }
      } else if idx < rawLines.count {
        codeAttr.append(NSAttributedString(string: rawLines[idx], attributes: [
          .font: font,
          .foregroundColor: NSColor.labelColor,
          .backgroundColor: lineBg,
        ]))
      }
      if idx + 1 < lineCount {
        codeAttr.append(NSAttributedString(string: "\n", attributes: [.font: font]))
      }
    }

    let codeLabel = NSTextField(labelWithAttributedString: codeAttr)
    codeLabel.isSelectable = true
    codeLabel.maximumNumberOfLines = 0
    cardStack.addArrangedSubview(codeLabel)
    return box
  }

  private func makeFrameRow(_ frame: ErrorStackFrame) -> NSView {
    let row = NSStackView()
    row.orientation = .horizontal
    row.alignment = .centerY
    row.spacing = 8

    let textStack = NSStackView()
    textStack.orientation = .vertical
    textStack.alignment = .leading
    textStack.spacing = 2

    let nameLabel = NSTextField(labelWithString: frame.name.isEmpty ? "(anonymous)" : frame.name)
    nameLabel.font = .monospacedSystemFont(ofSize: 12, weight: frame.internal ? .regular : .medium)
    nameLabel.textColor = frame.internal ? .secondaryLabelColor : .labelColor
    textStack.addArrangedSubview(nameLabel)

    let locLabel = NSTextField(labelWithString: "\(frame.file):\(frame.line):\(frame.column)")
    locLabel.font = .monospacedSystemFont(ofSize: 11, weight: .regular)
    locLabel.textColor = frame.internal ? .tertiaryLabelColor : .secondaryLabelColor
    textStack.addArrangedSubview(locLabel)

    row.addArrangedSubview(textStack)
    row.addArrangedSubview(NSView())

    if let location = frame.editorLocation {
      let tag = frameLocations.count
      frameLocations.append(location)
      let openButton = NSButton(title: "Open", target: self, action: #selector(openFrameInEditor(_:)))
      openButton.bezelStyle = .rounded
      openButton.controlSize = .small
      openButton.tag = tag
      row.addArrangedSubview(openButton)
    }

    return row
  }

  @objc private func reloadClicked() { onReload() }
  @objc private func dismissClicked() { onDismiss() }
  @objc private func prevClicked() { onNavigate(-1) }
  @objc private func nextClicked() { onNavigate(1) }

  @objc private func toggleInternalFrames() {
    if let report = currentReport {
      rebuildDetails(report)
    }
  }

  @objc private func openSourceInEditor() {
    if let location = sourceLocation {
      ErrorEditor.open(location)
    }
  }

  @objc private func openFrameInEditor(_ sender: NSButton) {
    guard frameLocations.indices.contains(sender.tag) else { return }
    ErrorEditor.open(frameLocations[sender.tag])
  }

  @objc private func copyClicked() {
    guard let report = currentReport else { return }
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString("\(report.title)\n\(report.displayMessage)", forType: .string)
    // Confirms the copy for a moment, like the iOS error sheet's checkmark.
    copyGeneration += 1
    let generation = copyGeneration
    copyButton.title = "Copied"
    copyButton.image = NSImage(systemSymbolName: "checkmark", accessibilityDescription: nil)
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.6) { [weak self] in
      guard let self, self.copyGeneration == generation else { return }
      self.resetCopyButton()
    }
  }

  private func resetCopyButton() {
    copyGeneration += 1
    copyButton.title = "Copy Error"
    copyButton.image = nil
  }
}

/// Compact floating banner for non-blocking warnings.
@MainActor
private final class WarningBannerController: NSObject {
  private var panel: NSPanel?
  private var button: NSButton?
  private let onOpen: () -> Void

  init(onOpen: @escaping () -> Void) {
    self.onOpen = onOpen
    super.init()
  }

  func show(errors: Int, warnings: Int) {
    var parts: [String] = []
    if errors > 0 { parts.append("\(errors) \(errors == 1 ? "Error" : "Errors")") }
    if warnings > 0 { parts.append("\(warnings) \(warnings == 1 ? "Warning" : "Warnings")") }
    let title = parts.joined(separator: " · ")

    if let panel, let button {
      button.title = title
      place(panel)
      return
    }

    let panel = NSPanel(
      contentRect: NSRect(x: 0, y: 0, width: 220, height: 34),
      styleMask: [.borderless, .nonactivatingPanel],
      backing: .buffered,
      defer: false
    )
    panel.isOpaque = false
    panel.backgroundColor = .clear
    panel.level = .floating
    panel.hasShadow = true

    let button = NSButton(title: title, target: self, action: #selector(clicked))
    button.bezelStyle = .rounded
    button.frame = NSRect(x: 4, y: 3, width: 212, height: 28)
    panel.contentView?.addSubview(button)
    self.panel = panel
    self.button = button
    place(panel)
  }

  private func place(_ panel: NSPanel) {
    DevTools.show(panel) { NSPoint(x: $0.midX - 110, y: $0.minY + 18) }
  }

  func hide() {
    DevTools.hide(panel)
    panel = nil
    button = nil
  }

  @objc private func clicked() {
    onOpen()
  }
}

private final class FlippedDevView: NSView {
  override var isFlipped: Bool { true }
}
#endif
