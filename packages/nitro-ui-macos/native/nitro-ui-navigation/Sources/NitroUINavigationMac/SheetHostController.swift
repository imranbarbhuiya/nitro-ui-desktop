internal import AppKit
internal import Foundation
internal import NitroUIRenderer

/// The root view of a modal sheet. It takes key focus so Escape and the screen's key listeners work in the sheet.
private final class SheetHostView: NSView {
  weak var controller: NSViewController?

  override var isFlipped: Bool { true }
  override var acceptsFirstResponder: Bool { true }
  override var wantsUpdateLayer: Bool { true }

  override func updateLayer() {
    layer?.backgroundColor = NSColor.windowBackgroundColor.cgColor
  }

  override func keyDown(with event: NSEvent) {
    if let controller, NitroKeyEvents.dispatch(event, from: controller) {
      return
    }
    if NitroKeyEvents.isEscape(event), let window {
      NitroKeyEvents.cancel(in: window)
      return
    }
    super.keyDown(with: event)
  }

  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    if let controller, NitroKeyEvents.dispatch(event, from: controller) {
      return true
    }
    return super.performKeyEquivalent(with: event)
  }
}

/// Hosts a modal screen or the collapsed inspector in a window sheet, with an optional grabber and a title bar with a close button.
final class SheetHostController: NSViewController {
  /// Called when the user closes the sheet with Escape or the close button.
  var onUserDismiss: (() -> Void)?
  var preferredSheetSize: NSSize = NSSize(width: 480, height: 360)
  var grabberVisible: Bool = false {
    didSet { updateChrome() }
  }
  var sheetCornerRadius: CGFloat? {
    didSet { updateChrome() }
  }
  var headerShown: Bool = true {
    didSet { updateChrome() }
  }
  var headerTitle: String = "" {
    didSet { titleLabel.stringValue = headerTitle }
  }
  var headerTint: NSColor? {
    didSet { closeButton.contentTintColor = headerTint }
  }

  private static let headerHeight: CGFloat = 36
  private let grabberView = FlippedView()
  private let headerView = NSView()
  private let titleLabel = NSTextField(labelWithString: "")
  private lazy var closeButton = NSButton(
    image: NSImage(systemSymbolName: "xmark", accessibilityDescription: NavigatorStrings.close) ?? NSImage(),
    target: self,
    action: #selector(closeClicked(_:))
  )
  private weak var contentChildView: NSView?
  private var firstResponderObservation: NSKeyValueObservation?

  override func loadView() {
    let host = SheetHostView(frame: NSRect(origin: .zero, size: preferredSheetSize))
    host.controller = self
    host.wantsLayer = true
    view = host
    preferredContentSize = preferredSheetSize

    grabberView.identifier = NSUserInterfaceItemIdentifier("NitroSheetGrabber")
    grabberView.layer?.cornerRadius = 2.5
    grabberView.setSystemBackgroundColor(.tertiaryLabelColor)
    host.addSubview(grabberView)

    headerView.identifier = NSUserInterfaceItemIdentifier("NitroSheetHeader")
    titleLabel.font = .boldSystemFont(ofSize: NSFont.systemFontSize)
    titleLabel.alignment = .center
    titleLabel.lineBreakMode = .byTruncatingTail
    titleLabel.stringValue = headerTitle
    headerView.addSubview(titleLabel)
    closeButton.identifier = NSUserInterfaceItemIdentifier("NitroSheetCloseButton")
    closeButton.bezelStyle = .texturedRounded
    closeButton.isBordered = false
    closeButton.toolTip = NavigatorStrings.close
    closeButton.contentTintColor = headerTint
    headerView.addSubview(closeButton)
    host.addSubview(headerView)
    updateChrome()
  }

  override func viewDidAppear() {
    super.viewDidAppear()
    // Keep key focus in the sheet so Escape reaches `cancelOperation(_:)` and key listeners fire, also after
    // a focused view resigns or goes away and leaves the sheet window as its own first responder.
    firstResponderObservation = view.window?.observe(\.firstResponder) { [weak self] _, _ in
      DispatchQueue.main.async {
        self?.takeKeyFocusIfUnclaimed()
      }
    }
    takeKeyFocusIfUnclaimed()
  }

  override func viewDidDisappear() {
    super.viewDidDisappear()
    firstResponderObservation = nil
  }

  private func takeKeyFocusIfUnclaimed() {
    // A focus change queued before the sheet closed must not act after it.
    guard firstResponderObservation != nil, isViewLoaded, let window = view.window,
          window.firstResponder === window else { return }
    window.makeFirstResponder(view)
  }

  func attachContentView(_ childView: NSView) {
    contentChildView = childView
    childView.autoresizingMask = [.width, .height]
    view.addSubview(childView, positioned: .below, relativeTo: grabberView)
    layoutSheetViews()
  }

  func applyOptions(
    detentFraction: CGFloat,
    parentSize: NSSize,
    grabberVisible: Bool,
    cornerRadius: CGFloat?
  ) {
    let width = min(max(360, parentSize.width * 0.72), max(360, parentSize.width - 40))
    let height = min(max(200, parentSize.height * detentFraction), max(200, parentSize.height - 24))
    let nextSize = NSSize(width: round(width), height: round(height))
    preferredSheetSize = nextSize
    preferredContentSize = nextSize
    self.grabberVisible = grabberVisible
    self.sheetCornerRadius = cornerRadius
    if isViewLoaded {
      view.setFrameSize(nextSize)
      view.window?.setContentSize(nextSize)
      layoutSheetViews()
    }
  }

  override func viewDidLayout() {
    super.viewDidLayout()
    layoutSheetViews()
  }

  override func cancelOperation(_ sender: Any?) {
    // Escape while typing belongs to the text field; it does not close the sheet.
    guard !(view.window?.firstResponder is NSText) else { return }
    onUserDismiss?()
  }

  @objc private func closeClicked(_ sender: Any?) {
    onUserDismiss?()
  }

  private func updateChrome() {
    guard isViewLoaded else { return }
    grabberView.isHidden = !grabberVisible
    headerView.isHidden = !headerShown
    if let radius = sheetCornerRadius {
      view.layer?.cornerRadius = max(0, radius)
      view.layer?.masksToBounds = true
    } else {
      view.layer?.cornerRadius = 0
      view.layer?.masksToBounds = false
    }
    layoutSheetViews()
  }

  private func layoutSheetViews() {
    guard isViewLoaded else { return }
    var top: CGFloat = 0
    if grabberVisible {
      grabberView.frame = NSRect(x: (view.bounds.width - 36) / 2, y: 6, width: 36, height: 5)
      top = 16
    }
    if headerShown {
      headerView.frame = NSRect(x: 0, y: top, width: view.bounds.width, height: Self.headerHeight)
      let buttonSize: CGFloat = 28
      closeButton.frame = NSRect(
        x: headerView.bounds.width - buttonSize - 10,
        y: (Self.headerHeight - buttonSize) / 2,
        width: buttonSize,
        height: buttonSize
      )
      let labelHeight = ceil(titleLabel.intrinsicContentSize.height)
      let inset = buttonSize + 20
      titleLabel.frame = NSRect(
        x: inset,
        y: (Self.headerHeight - labelHeight) / 2,
        width: max(0, headerView.bounds.width - inset * 2),
        height: labelHeight
      )
      top += Self.headerHeight
    }
    contentChildView?.frame = NSRect(
      x: 0,
      y: top,
      width: view.bounds.width,
      height: max(0, view.bounds.height - top)
    )
  }
}
