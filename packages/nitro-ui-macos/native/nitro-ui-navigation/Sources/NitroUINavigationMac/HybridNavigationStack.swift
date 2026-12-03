internal import AppKit
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer

private final class StackToolbarDelegate: NSObject, NSToolbarDelegate {
  static let toolbarIdentifier = NSToolbar.Identifier("NitroNavigationStackToolbar")
  static let backItemIdentifier = NSToolbarItem.Identifier("NitroNavigationStackBack")

  var showsBackButton: Bool = false
  var headerTint: NSColor? {
    didSet {
      backButton?.contentTintColor = headerTint
    }
  }
  var onBack: (() -> Void)?
  private weak var backButton: NSButton?

  func toolbarAllowedItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
    [Self.backItemIdentifier, .flexibleSpace]
  }

  func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
    showsBackButton ? [Self.backItemIdentifier, .flexibleSpace] : [.flexibleSpace]
  }

  func toolbar(
    _ toolbar: NSToolbar,
    itemForItemIdentifier itemIdentifier: NSToolbarItem.Identifier,
    willBeInsertedIntoToolbar flag: Bool
  ) -> NSToolbarItem? {
    guard itemIdentifier == Self.backItemIdentifier else { return nil }
    let item = NSToolbarItem(itemIdentifier: Self.backItemIdentifier)
    item.label = "Back"
    item.paletteLabel = "Back"
    item.toolTip = "Go Back"
    item.isNavigational = true
    let button = NSButton(
      image: NSImage(systemSymbolName: "chevron.backward", accessibilityDescription: "Back") ?? NSImage(),
      target: self,
      action: #selector(handleBack(_:))
    )
    button.bezelStyle = .texturedRounded
    button.contentTintColor = headerTint
    backButton = button
    item.view = button
    return item
  }

  @objc private func handleBack(_ sender: Any?) {
    onBack?()
  }
}

private final class ModalSheetHostController: NSViewController {
  var onDidDisappear: (() -> Void)?
  var preferredSheetSize: NSSize = NSSize(width: 480, height: 360)
  var grabberVisible: Bool = false {
    didSet { updateChrome() }
  }
  var sheetCornerRadius: CGFloat? {
    didSet { updateChrome() }
  }

  private let grabberView = NSView()
  private weak var contentChildView: NSView?

  override func loadView() {
    let host = FlippedView(frame: NSRect(origin: .zero, size: preferredSheetSize))
    host.setSystemBackgroundColor(.windowBackgroundColor)
    host.wantsLayer = true
    view = host
    preferredContentSize = preferredSheetSize

    grabberView.identifier = NSUserInterfaceItemIdentifier("NitroSheetGrabber")
    grabberView.wantsLayer = true
    grabberView.layer?.cornerRadius = 2.5
    grabberView.layer?.backgroundColor = NSColor.tertiaryLabelColor.cgColor
    grabberView.isHidden = !grabberVisible
    host.addSubview(grabberView)
    updateChrome()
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

  override func viewDidDisappear() {
    super.viewDidDisappear()
    onDidDisappear?()
  }

  private func updateChrome() {
    guard isViewLoaded else { return }
    grabberView.isHidden = !grabberVisible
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
    let topOffset: CGFloat = grabberVisible ? 16 : 0
    if grabberVisible {
      grabberView.frame = NSRect(x: (view.bounds.width - 36) / 2, y: 6, width: 36, height: 5)
    }
    contentChildView?.frame = NSRect(
      x: 0,
      y: topOffset,
      width: view.bounds.width,
      height: max(0, view.bounds.height - topOffset)
    )
  }
}

final class HybridNavigationStack: HybridNavigationStackSpec {
  typealias AllowedChildrenType = HybridNavigationScreen

  let view = FlippedView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private let stackController = MacStackContainerController()
  private let toolbarDelegate = StackToolbarDelegate()
  private var ownsWindowToolbar = false
  private weak var attachedWindow: NSWindow?
  private var screens: [HybridNavigationScreen] = []
  private var sharedElementIdsByController: [ObjectIdentifier: String] = [:]
  private var presentedModals: [(screen: HybridNavigationScreen, host: ModalSheetHostController)] = []
  private var listeners: [UUID: any Callback<Double, Void>] = [:]

  override init() throws {
    try super.init()
    stackController.onPopRequested = { [weak self] count in
      self?.notifyPop(count)
    }
    stackController.onTopViewControllerChanged = { [weak self] _ in
      self?.syncWindowChrome()
    }
    stackController.sharedElementIdForController = { [weak self] controller in
      guard let self else { return nil }
      if let live = self.screens.first(where: { $0.viewController.viewController === controller })?.sharedElementId {
        return live
      }
      return self.sharedElementIdsByController[ObjectIdentifier(controller)]
    }
    toolbarDelegate.onBack = { [weak self] in
      _ = self?.stackController.requestPopOne()
    }
  }

  func attachTo(parent: any HybridViewControllerSpec) throws {
    let parentController = parent.viewController
    if stackController.parent !== parentController {
      stackController.removeFromParent()
      parentController.addChild(stackController)
    }
    stackController.view.frame = view.bounds
    stackController.view.autoresizingMask = [.width, .height]
    if stackController.view.superview !== view {
      view.addSubview(stackController.view)
    }
    attachedWindow = view.window
    syncWindowChrome()
    updateControllers()
  }

  func removeFromParent() throws {
    for modal in presentedModals.reversed() {
      modal.host.onDidDisappear = nil
      if modal.host.presentingViewController != nil {
        stackController.dismiss(modal.host)
      }
    }
    presentedModals.removeAll()
    if ownsWindowToolbar, let window = attachedWindow,
       window.toolbar?.identifier == StackToolbarDelegate.toolbarIdentifier {
      window.toolbar = nil
    }
    ownsWindowToolbar = false
    attachedWindow = nil
    stackController.view.removeFromSuperview()
    stackController.removeFromParent()
  }

  func appendChild(child: any HybridViewSpec) throws {
    guard let screen = child as? HybridNavigationScreen else {
      throw RuntimeError("A navigation stack only accepts navigation screens.")
    }
    screens.removeAll { $0 === screen }
    screens.append(screen)
    screen.parentReference = self
    updateControllers()
  }

  func insertBefore(child: any HybridViewSpec, beforeChild: any HybridViewSpec) throws {
    if child === beforeChild { return }
    guard let screen = child as? HybridNavigationScreen else {
      throw RuntimeError("A navigation stack only accepts navigation screens.")
    }
    screens.removeAll { $0 === screen }
    guard let index = screens.firstIndex(where: { $0 === beforeChild }) else {
      throw RuntimeError("The screen to insert before is not in this stack.")
    }
    screens.insert(screen, at: index)
    screen.parentReference = self
    updateControllers()
  }

  func removeChild(child: any HybridViewSpec) throws {
    screens.removeAll { $0 === child }
    child.parentReference = nil
    updateControllers()
  }

  func addOnPopListener(listener: any Callback<Double, Void>) throws -> ListenerSubscription {
    let id = UUID()
    listeners[id] = listener
    return ListenerSubscription(remove: .native { [weak self] in
      self?.listeners.removeValue(forKey: id)
    })
  }

  func screenMetadataChanged(_ screen: HybridNavigationScreen) {
    if let presented = presentedModals.first(where: { $0.screen === screen }) {
      let parentSize = view.window?.contentView?.bounds.size ?? NSSize(width: 680, height: 520)
      presented.host.applyOptions(
        detentFraction: screen.resolvedSheetDetentFraction,
        parentSize: parentSize,
        grabberVisible: screen.sheetGrabberVisible ?? false,
        cornerRadius: screen.sheetCornerRadius.map { CGFloat($0) }
      )
    }
    syncWindowChrome()
  }

  private func syncSharedElementIds() {
    for screen in screens {
      let key = ObjectIdentifier(screen.viewController.viewController)
      if let id = screen.sharedElementId, !id.isEmpty {
        sharedElementIdsByController[key] = id
      } else {
        sharedElementIdsByController.removeValue(forKey: key)
      }
    }
  }

  private func pruneStaleSharedElementIds() {
    let liveKeys = Set(screens.map { ObjectIdentifier($0.viewController.viewController) })
    sharedElementIdsByController = sharedElementIdsByController.filter { liveKeys.contains($0.key) }
  }

  private func updateControllers() {
    syncSharedElementIds()
    let cards = screens.filter { $0 === screens.first || $0.presentation == .card }
    let controllers = cards.map { $0.viewController.viewController }
    stackController.setViewControllers(controllers, animated: view.window != nil)
    pruneStaleSharedElementIds()
    updateModals()
    syncWindowChrome()
  }

  private func updateModals() {
    let modals = screens.filter { $0 !== screens.first && $0.presentation == .modal }
    var kept = 0
    for existing in presentedModals {
      if kept == modals.count || existing.screen !== modals[kept] { break }
      kept += 1
    }
    while presentedModals.count > kept {
      let removed = presentedModals.removeLast()
      removed.host.onDidDisappear = nil
      if removed.host.presentingViewController != nil {
        stackController.dismiss(removed.host)
      }
      removed.screen.viewController.viewController.view.removeFromSuperview()
      removed.screen.viewController.viewController.removeFromParent()
    }
    guard view.window != nil else { return }
    let parentSize = view.window?.contentView?.bounds.size ?? NSSize(width: 680, height: 520)
    for screen in modals.dropFirst(kept) {
      let host = ModalSheetHostController()
      host.applyOptions(
        detentFraction: screen.resolvedSheetDetentFraction,
        parentSize: parentSize,
        grabberVisible: screen.sheetGrabberVisible ?? false,
        cornerRadius: screen.sheetCornerRadius.map { CGFloat($0) }
      )
      let childVC = screen.viewController.viewController
      host.addChild(childVC)
      host.attachContentView(childVC.view)
      host.onDidDisappear = { [weak self, weak screen] in
        guard let self, let screen else { return }
        self.didDismissModal(screen)
      }
      let presenter: NSViewController = presentedModals.last?.host ?? stackController
      presenter.presentAsSheet(host)
      presentedModals.append((screen, host))
    }
  }

  private func didDismissModal(_ screen: HybridNavigationScreen) {
    guard let modalIndex = presentedModals.firstIndex(where: { $0.screen === screen }),
          let screenIndex = screens.firstIndex(where: { $0 === screen }) else {
      return
    }
    presentedModals.removeLast(presentedModals.count - modalIndex)
    let removed = Array(screens.dropFirst(screenIndex))
    for item in removed { item.parentReference = nil }
    screens.removeLast(removed.count)
    notifyPop(removed.count)
  }

  private func syncWindowChrome() {
    let window = view.window ?? attachedWindow
    attachedWindow = window
    guard let window else { return }

    let topScreen: HybridNavigationScreen? = stackController.topViewController.flatMap { topVC in
      screens.first(where: { $0.viewController.viewController === topVC })
    }
    let headerShown = topScreen?.headerShown ?? true
    let canGoBack = stackController.viewControllers.count > 1 && headerShown
    toolbarDelegate.showsBackButton = canGoBack
    toolbarDelegate.headerTint = topScreen?.headerTint
    if window.toolbar == nil && canGoBack {
      let toolbar = NSToolbar(identifier: StackToolbarDelegate.toolbarIdentifier)
      toolbar.delegate = toolbarDelegate
      toolbar.displayMode = .iconOnly
      toolbar.allowsUserCustomization = false
      window.toolbar = toolbar
      window.toolbarStyle = .unified
      ownsWindowToolbar = true
    } else if ownsWindowToolbar, let toolbar = window.toolbar,
              toolbar.identifier == StackToolbarDelegate.toolbarIdentifier {
      let desired = toolbarDelegate.toolbarDefaultItemIdentifiers(toolbar)
      let current = toolbar.items.map(\.itemIdentifier)
      if current != desired {
        while !toolbar.items.isEmpty {
          toolbar.removeItem(at: 0)
        }
        for (idx, id) in desired.enumerated() {
          toolbar.insertItem(withItemIdentifier: id, at: idx)
        }
      }
    }

    if ownsWindowToolbar || window.toolbar == nil,
       let screen = topScreen {
      if screen.headerShown, let title = screen.title, !title.isEmpty {
        window.title = title
      } else if !screen.headerShown {
        window.title = ""
      }
    }
  }

  private func notifyPop(_ removedCount: Int) {
    guard removedCount > 0 else { return }
    let currentListeners = Array(listeners.values)
    let countValue = Double(removedCount)
    for listener in currentListeners {
      do {
        try listener.callSync(countValue)
      } catch {
        UIErrorHandler.report(error)
      }
    }
  }
}
