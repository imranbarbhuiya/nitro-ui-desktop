public import AppKit
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer

/// Diagnostics snapshot for verifying native `NSSplitViewController` state in self-tests and autopilot.
public struct NitroSplitDiagnosticsSnapshot {
  public let isCollapsed: Bool
  public let sidebarCollapsed: Bool
  public let sidebarWidth: CGFloat
  public let contentWidth: CGFloat
  public let inspectorVisible: Bool
  public let inspectorWidth: CGFloat
  public let displayMode: String
  public let isSidebarItem: Bool
}

public enum NitroSplitDiagnostics {
  @MainActor
  public static func inspect(in root: NSView) -> [NitroSplitDiagnosticsSnapshot] {
    var results: [NitroSplitDiagnosticsSnapshot] = []
    collect(in: root, into: &results)
    return results
  }

  @MainActor
  public static func setSidebarDividerPosition(
    _ position: CGFloat,
    at index: Int = 0,
    in root: NSView
  ) -> Bool {
    var hosts: [NitroSplitViewController] = []
    collectControllers(in: root, into: &hosts)
    guard index >= 0, index < hosts.count else { return false }
    let controller = hosts[index]
    controller.splitView.setPosition(position, ofDividerAt: 0)
    controller.splitView.layoutSubtreeIfNeeded()
    return true
  }

  @MainActor
  public static func toggleSidebar(at index: Int = 0, in root: NSView) -> Bool {
    var hosts: [NitroSplitViewController] = []
    collectControllers(in: root, into: &hosts)
    guard index >= 0, index < hosts.count else { return false }
    hosts[index].toggleSidebar(nil)
    return true
  }

  @MainActor
  private static func collect(in view: NSView, into out: inout [NitroSplitDiagnosticsSnapshot]) {
    if let hostView = view as? SplitHostView, let owner = hostView.owner {
      out.append(owner.diagnosticsSnapshot())
    }
    for sub in view.subviews {
      collect(in: sub, into: &out)
    }
  }

  @MainActor
  private static func collectControllers(in view: NSView, into out: inout [NitroSplitViewController]) {
    if let hostView = view as? SplitHostView, let controller = hostView.owner?.splitController {
      out.append(controller)
    }
    for sub in view.subviews {
      collectControllers(in: sub, into: &out)
    }
  }
}

private final class SplitHostView: FlippedView {
  weak var owner: HybridNavigationSplit?
}

final class NitroSplitViewController: NSSplitViewController {
  var onDidLayout: (() -> Void)?
  var onDidResizeSubviews: (() -> Void)?
  var onWindowChanged: ((NSWindow?) -> Void)?

  override func viewDidLayout() {
    super.viewDidLayout()
    onDidLayout?()
  }

  override func viewDidAppear() {
    super.viewDidAppear()
    onWindowChanged?(view.window)
    onDidLayout?()
  }

  override func viewWillDisappear() {
    super.viewWillDisappear()
    onWindowChanged?(nil)
  }

  override func splitViewDidResizeSubviews(_ notification: Notification) {
    super.splitViewDidResizeSubviews(notification)
    onDidResizeSubviews?()
  }
}

private final class SplitToolbarDelegate: NSObject, NSToolbarDelegate {
  static let toolbarIdentifier = NSToolbar.Identifier("NitroNavigationSplitToolbar")
  static let backItemIdentifier = NSToolbarItem.Identifier("NitroNavigationSplitBack")

  var showsSidebarToggle: Bool = true
  var showsBackButton: Bool = false
  var onBack: (() -> Void)?
  var onToggleSidebar: (() -> Void)?

  func toolbarAllowedItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
    [.toggleSidebar, Self.backItemIdentifier, .sidebarTrackingSeparator, .flexibleSpace]
  }

  func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
    var items: [NSToolbarItem.Identifier] = []
    if showsSidebarToggle {
      items.append(.toggleSidebar)
    }
    items.append(.sidebarTrackingSeparator)
    if showsBackButton {
      items.append(Self.backItemIdentifier)
    }
    items.append(.flexibleSpace)
    return items
  }

  func toolbar(
    _ toolbar: NSToolbar,
    itemForItemIdentifier itemIdentifier: NSToolbarItem.Identifier,
    willBeInsertedIntoToolbar flag: Bool
  ) -> NSToolbarItem? {
    if itemIdentifier == .toggleSidebar {
      let item = NSToolbarItem(itemIdentifier: .toggleSidebar)
      item.label = "Sidebar"
      item.paletteLabel = "Toggle Sidebar"
      item.toolTip = "Toggle Sidebar"
      item.image = NSImage(systemSymbolName: "sidebar.leading", accessibilityDescription: "Toggle Sidebar")
      item.isNavigational = true
      item.target = self
      item.action = #selector(handleToggleSidebar(_:))
      return item
    }
    if itemIdentifier == Self.backItemIdentifier {
      let item = NSToolbarItem(itemIdentifier: Self.backItemIdentifier)
      item.label = "Back"
      item.paletteLabel = "Back"
      item.toolTip = "Go Back"
      item.image = NSImage(systemSymbolName: "chevron.backward", accessibilityDescription: "Back")
      item.isNavigational = true
      item.target = self
      item.action = #selector(handleBack(_:))
      return item
    }
    return nil
  }

  @objc private func handleToggleSidebar(_ sender: Any?) {
    onToggleSidebar?()
  }

  @objc private func handleBack(_ sender: Any?) {
    onBack?()
  }
}

private final class InspectorSheetController: NSViewController {
  var onDidDisappear: (() -> Void)?

  override func loadView() {
    view = FlippedView(frame: NSRect(x: 0, y: 0, width: 340, height: 420))
  }

  override func viewDidDisappear() {
    super.viewDidDisappear()
    onDidDisappear?()
  }
}

final class HybridNavigationSplit: HybridNavigationSplitSpec {
  typealias AllowedChildrenType = HybridNavigationScreen

  let view: NSView
  private let hostView = SplitHostView()
  let layoutNode = LayoutNode()
  weak var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  let splitController = NitroSplitViewController()
  private let primary = MacStackContainerController()
  private let secondary = MacStackContainerController()
  private let inspector = MacStackContainerController()

  private let sidebarItem: NSSplitViewItem
  private let contentItem: NSSplitViewItem
  private let inspectorItem: NSSplitViewItem
  private var inspectorItemAdded = false
  private var inspectorSheetWrapper: InspectorSheetController?

  private var sidebarCollapsedObserver: NSKeyValueObservation?
  private var inspectorCollapsedObserver: NSKeyValueObservation?

  private let ownToolbarDelegate = SplitToolbarDelegate()
  private var ownsWindowToolbar = false
  private weak var attachedWindow: NSWindow?

  // The first screen is placeholder, the second is inspector, and the rest are routes starting with sidebar.
  private var screens: [HybridNavigationScreen] = []
  private var popListeners: [UUID: any Callback<Double, Void>] = [:]
  private var collapsedListeners: [UUID: any Callback<Bool, Void>] = [:]
  private var displayModeListeners: [UUID: any Callback<SplitDisplayMode, Void>] = [:]
  private var inspectorHiddenListeners: [UUID: any Callback<(), Void>] = [:]

  private var updatesControllersSoon = false
  private var updatesInspectorSoon = false
  private var reportsDisplayModeSoon = false
  private var hasAppliedInitialSidebarWidth = false
  private var isUpdatingInspectorProgrammatically = false
  private var isUpdatingCollapseProgrammatically = false

  private(set) var isCollapsed = false
  private(set) var displayMode: SplitDisplayMode = .sidebarbesidedetail

  var prefersCollapsed = false {
    didSet {
      evaluateCollapsedState()
    }
  }

  var preferredDisplayMode: SplitDisplayMode = .automatic {
    didSet {
      applyPreferredDisplayMode()
    }
  }

  var preferredSplitBehavior: SplitBehavior = .automatic

  var showsSidebarToggle = true {
    didSet {
      ownToolbarDelegate.showsSidebarToggle = showsSidebarToggle
      syncOwnToolbar()
    }
  }

  var preferredSidebarWidth: Double? {
    didSet {
      hasAppliedInitialSidebarWidth = false
      applySidebarWidthConstraints()
      applyPreferredSidebarWidthIfPossible()
    }
  }

  var minimumSidebarWidth: Double? {
    didSet {
      applySidebarWidthConstraints()
      evaluateCollapsedState()
    }
  }

  var maximumSidebarWidth: Double? {
    didSet {
      applySidebarWidthConstraints()
    }
  }

  var inspectorVisible = false {
    didSet {
      updateInspectorSoon()
    }
  }

  var preferredInspectorWidth: Double? {
    didSet {
      applyInspectorWidthConstraints()
    }
  }

  var minimumDetailWidth: Double? {
    didSet {
      applyDetailWidthConstraints()
      evaluateCollapsedState()
    }
  }

  override init() throws {
    view = hostView
    sidebarItem = NSSplitViewItem(sidebarWithViewController: primary)
    contentItem = NSSplitViewItem(viewController: secondary)
    if #available(macOS 14.0, *) {
      inspectorItem = NSSplitViewItem(inspectorWithViewController: inspector)
    } else {
      inspectorItem = NSSplitViewItem(viewController: inspector)
    }
    try super.init()

    hostView.owner = self

    sidebarItem.canCollapse = true
    sidebarItem.allowsFullHeightLayout = true
    sidebarItem.holdingPriority = .defaultLow + 1
    contentItem.canCollapse = false
    contentItem.holdingPriority = .defaultLow
    inspectorItem.canCollapse = true
    inspectorItem.isCollapsed = true
    inspectorItem.holdingPriority = .defaultLow + 2

    applySidebarWidthConstraints()
    applyDetailWidthConstraints()
    applyInspectorWidthConstraints()

    splitController.splitView.isVertical = true
    splitController.splitView.dividerStyle = .thin
    splitController.addSplitViewItem(sidebarItem)
    splitController.addSplitViewItem(contentItem)

    splitController.onDidLayout = { [weak self] in
      self?.handleSplitDidLayout()
    }
    splitController.onDidResizeSubviews = { [weak self] in
      self?.handleSplitDidResize()
    }
    splitController.onWindowChanged = { [weak self] window in
      self?.handleWindowChanged(window)
    }

    secondary.onPopRequested = { [weak self] count in
      self?.notifyPop(count)
    }
    secondary.onTopViewControllerChanged = { [weak self] _ in
      self?.syncWindowTitleAndToolbar()
    }

    ownToolbarDelegate.onToggleSidebar = { [weak self] in
      self?.splitController.toggleSidebar(nil)
    }
    ownToolbarDelegate.onBack = { [weak self] in
      _ = self?.secondary.requestPopOne()
    }

    sidebarCollapsedObserver = sidebarItem.observe(\.isCollapsed, options: [.old, .new]) { [weak self] _, _ in
      guard let self, !self.isUpdatingCollapseProgrammatically else { return }
      self.reportDisplayModeSoon()
    }
    inspectorCollapsedObserver = inspectorItem.observe(\.isCollapsed, options: [.old, .new]) { [weak self] item, change in
      guard let self, !self.isUpdatingInspectorProgrammatically else { return }
      if change.oldValue == false, item.isCollapsed == true, self.inspectorVisible {
        self.didCloseInspectorFromUser()
      }
    }
  }

  deinit {
    sidebarCollapsedObserver?.invalidate()
    inspectorCollapsedObserver?.invalidate()
  }

  func attachTo(parent: any HybridViewControllerSpec) throws {
    installObserversIfNeeded()
    let parentController = parent.viewController
    if splitController.parent !== parentController {
      splitController.removeFromParent()
      parentController.addChild(splitController)
    }
    splitController.view.frame = hostView.bounds
    splitController.view.autoresizingMask = [.width, .height]
    if splitController.view.superview !== hostView {
      hostView.addSubview(splitController.view)
    }
    handleWindowChanged(hostView.window)
    evaluateCollapsedState()
    updateControllers(animated: false)
    applyPreferredDisplayMode()
    applyPreferredSidebarWidthIfPossible()
    updateInspector()
  }

  private func installObserversIfNeeded() {
    if sidebarCollapsedObserver == nil {
      sidebarCollapsedObserver = sidebarItem.observe(\.isCollapsed, options: [.old, .new]) { [weak self] _, _ in
        guard let self, !self.isUpdatingCollapseProgrammatically else { return }
        self.reportDisplayModeSoon()
      }
    }
    if inspectorCollapsedObserver == nil {
      inspectorCollapsedObserver = inspectorItem.observe(\.isCollapsed, options: [.old, .new]) { [weak self] item, change in
        guard let self, !self.isUpdatingInspectorProgrammatically else { return }
        if change.oldValue == false, item.isCollapsed == true, self.inspectorVisible {
          self.didCloseInspectorFromUser()
        }
      }
    }
  }

  func removeFromParent() throws {
    sidebarCollapsedObserver?.invalidate()
    sidebarCollapsedObserver = nil
    inspectorCollapsedObserver?.invalidate()
    inspectorCollapsedObserver = nil

    if ownsWindowToolbar, let window = attachedWindow,
       window.toolbar?.identifier == SplitToolbarDelegate.toolbarIdentifier {
      window.toolbar = nil
    }
    ownsWindowToolbar = false
    attachedWindow = nil

    dismissInspectorSheetIfNeeded()
    primary.detachAll()
    secondary.detachAll()
    inspector.detachAll()
    splitController.view.removeFromSuperview()
    splitController.removeFromParent()
  }

  func appendChild(child: any HybridViewSpec) throws {
    guard let screen = child as? HybridNavigationScreen else {
      throw RuntimeError("A split navigator only accepts navigation screens.")
    }
    screens.removeAll { $0 === screen }
    screens.append(screen)
    screen.parentReference = self
    updateControllersSoon()
  }

  func insertBefore(child: any HybridViewSpec, beforeChild: any HybridViewSpec) throws {
    if child === beforeChild { return }
    guard let screen = child as? HybridNavigationScreen else {
      throw RuntimeError("A split navigator only accepts navigation screens.")
    }
    screens.removeAll { $0 === screen }
    guard let index = screens.firstIndex(where: { $0 === beforeChild }) else {
      throw RuntimeError("The screen to insert before is not in this split navigator.")
    }
    screens.insert(screen, at: index)
    screen.parentReference = self
    updateControllersSoon()
  }

  func removeChild(child: any HybridViewSpec) throws {
    screens.removeAll { $0 === child }
    child.parentReference = nil
    updateControllersSoon()
  }

  func addOnCollapsedChangedListener(listener: any Callback<Bool, Void>) throws -> ListenerSubscription {
    let id = UUID()
    collapsedListeners[id] = listener
    return ListenerSubscription(remove: .native { [weak self] in
      self?.collapsedListeners.removeValue(forKey: id)
    })
  }

  func addOnPopListener(listener: any Callback<Double, Void>) throws -> ListenerSubscription {
    let id = UUID()
    popListeners[id] = listener
    return ListenerSubscription(remove: .native { [weak self] in
      self?.popListeners.removeValue(forKey: id)
    })
  }

  func restoreScreens() throws {
    updateControllersSoon()
  }

  func addOnDisplayModeChangedListener(listener: any Callback<SplitDisplayMode, Void>) throws -> ListenerSubscription {
    let id = UUID()
    displayModeListeners[id] = listener
    return ListenerSubscription(remove: .native { [weak self] in
      self?.displayModeListeners.removeValue(forKey: id)
    })
  }

  func showSidebar() throws {
    if isCollapsed { return }
    if sidebarItem.isCollapsed {
      sidebarItem.isCollapsed = false
      applyPreferredSidebarWidthIfPossible()
    }
    reportDisplayMode()
  }

  func hideSidebar() throws {
    if isCollapsed { return }
    if !sidebarItem.isCollapsed {
      sidebarItem.isCollapsed = true
    }
    reportDisplayMode()
  }

  func addOnInspectorHiddenListener(listener: any Callback<(), Void>) throws -> ListenerSubscription {
    let id = UUID()
    inspectorHiddenListeners[id] = listener
    return ListenerSubscription(remove: .native { [weak self] in
      self?.inspectorHiddenListeners.removeValue(forKey: id)
    })
  }

  func screenMetadataChanged(_ screen: HybridNavigationScreen) {
    _ = screen
    syncWindowTitleAndToolbar()
  }

  func diagnosticsSnapshot() -> NitroSplitDiagnosticsSnapshot {
    let modeName: String
    switch displayMode {
    case .automatic:
      modeName = "automatic"
    case .detailonly:
      modeName = "detailOnly"
    case .sidebarbesidedetail:
      modeName = "sidebarBesideDetail"
    case .sidebaroverdetail:
      modeName = "sidebarOverDetail"
    }
    let sidebarW = sidebarItem.isCollapsed ? 0 : primary.view.frame.width
    let contentW = secondary.view.frame.width
    let inspW = (inspectorItemAdded && !inspectorItem.isCollapsed) ? inspector.view.frame.width : 0
    return NitroSplitDiagnosticsSnapshot(
      isCollapsed: isCollapsed,
      sidebarCollapsed: sidebarItem.isCollapsed,
      sidebarWidth: sidebarW,
      contentWidth: contentW,
      inspectorVisible: inspectorVisible,
      inspectorWidth: inspW,
      displayMode: modeName,
      isSidebarItem: sidebarItem.behavior == .sidebar
    )
  }

  // MARK: - Layout & Constraints

  private var isInWindow: Bool {
    splitController.isViewLoaded && splitController.view.window != nil
  }

  private func applySidebarWidthConstraints() {
    let minWidth = CGFloat(minimumSidebarWidth ?? 180)
    sidebarItem.minimumThickness = max(120, minWidth)
    if let maximumSidebarWidth {
      sidebarItem.maximumThickness = max(sidebarItem.minimumThickness, CGFloat(maximumSidebarWidth))
    } else {
      sidebarItem.maximumThickness = max(sidebarItem.minimumThickness, 360)
    }
  }

  private func applyDetailWidthConstraints() {
    if let minimumDetailWidth {
      contentItem.minimumThickness = max(180, CGFloat(minimumDetailWidth))
    } else {
      contentItem.minimumThickness = 320
    }
  }

  private func applyInspectorWidthConstraints() {
    if let preferredInspectorWidth {
      let clamped = max(180, CGFloat(preferredInspectorWidth))
      inspectorItem.minimumThickness = clamped
      inspectorItem.maximumThickness = clamped
    } else {
      inspectorItem.minimumThickness = 240
      inspectorItem.maximumThickness = 360
    }
  }

  private func applyPreferredSidebarWidthIfPossible() {
    guard !isCollapsed, !sidebarItem.isCollapsed else { return }
    let totalWidth = splitController.splitView.bounds.width
    guard totalWidth > 0 else { return }
    let desired: CGFloat
    if let preferredSidebarWidth {
      desired = CGFloat(preferredSidebarWidth)
    } else {
      desired = max(sidebarItem.minimumThickness, 224)
    }
    let clamped = min(max(desired, sidebarItem.minimumThickness), sidebarItem.maximumThickness)
    if totalWidth > clamped + 120 {
      splitController.splitView.setPosition(clamped, ofDividerAt: 0)
      hasAppliedInitialSidebarWidth = true
    }
  }

  private func handleSplitDidLayout() {
    if let window = splitController.view.window, attachedWindow !== window {
      handleWindowChanged(window)
    }
    evaluateCollapsedState()
    if !hasAppliedInitialSidebarWidth {
      applyPreferredSidebarWidthIfPossible()
    }
    reportDisplayModeSoon()
  }

  private func handleSplitDidResize() {
    evaluateCollapsedState()
    reportDisplayModeSoon()
  }

  private func handleWindowChanged(_ window: NSWindow?) {
    if attachedWindow === window { return }
    attachedWindow = window
    guard let window else { return }
    if window.toolbar == nil && showsSidebarToggle {
      let toolbar = NSToolbar(identifier: SplitToolbarDelegate.toolbarIdentifier)
      toolbar.delegate = ownToolbarDelegate
      toolbar.displayMode = .iconOnly
      toolbar.allowsUserCustomization = false
      window.toolbar = toolbar
      window.toolbarStyle = .unified
      ownsWindowToolbar = true
    }
    syncWindowTitleAndToolbar()
  }

  private func syncOwnToolbar() {
    guard let window = attachedWindow else { return }
    if ownsWindowToolbar, let toolbar = window.toolbar,
       toolbar.identifier == SplitToolbarDelegate.toolbarIdentifier {
      let desired = ownToolbarDelegate.toolbarDefaultItemIdentifiers(toolbar)
      let current = toolbar.items.map(\.itemIdentifier)
      if current != desired {
        while !toolbar.items.isEmpty {
          toolbar.removeItem(at: 0)
        }
        for (idx, id) in desired.enumerated() {
          toolbar.insertItem(withItemIdentifier: id, at: idx)
        }
      }
    } else if window.toolbar == nil && showsSidebarToggle {
      handleWindowChanged(window)
    }
  }

  private func syncWindowTitleAndToolbar() {
    let canGoBack = secondary.viewControllers.count > 1
    ownToolbarDelegate.showsBackButton = canGoBack
    syncOwnToolbar()

    guard let window = attachedWindow else { return }
    // Only set window title when we own the toolbar or no toolbar custom title is active.
    if ownsWindowToolbar || window.toolbar == nil {
      if let topVC = secondary.topViewController,
         let screen = screens.first(where: { $0.viewController.viewController === topVC }) {
        if screen.headerShown, let title = screen.title, !title.isEmpty {
          window.title = title
        }
      }
    }
  }

  // MARK: - Collapse / Expand & Display Mode

  private func evaluateCollapsedState() {
    let width = splitController.view.bounds.width
    let shouldCollapse: Bool
    if prefersCollapsed {
      shouldCollapse = true
    } else if width > 0 {
      let minSide = CGFloat(minimumSidebarWidth ?? 180)
      let minDet = CGFloat(minimumDetailWidth ?? 320)
      shouldCollapse = width < (minSide + minDet)
    } else {
      shouldCollapse = false
    }
    setCollapsed(shouldCollapse)
  }

  private func setCollapsed(_ collapsed: Bool) {
    guard isCollapsed != collapsed else { return }
    isCollapsed = collapsed
    isUpdatingCollapseProgrammatically = true
    if collapsed {
      sidebarItem.isCollapsed = true
    } else {
      sidebarItem.isCollapsed = (preferredDisplayMode == .detailonly)
    }
    isUpdatingCollapseProgrammatically = false

    updateControllers(animated: false)
    if !collapsed {
      applyPreferredSidebarWidthIfPossible()
    }
    updateInspector()

    let currentListeners = Array(collapsedListeners.values)
    for listener in currentListeners {
      do {
        try listener.callSync(collapsed)
      } catch {
        UIErrorHandler.report(error)
      }
    }
    if !collapsed {
      reportDisplayModeSoon()
    }
  }

  private func applyPreferredDisplayMode() {
    guard !isCollapsed else { return }
    switch preferredDisplayMode {
    case .detailonly:
      sidebarItem.isCollapsed = true
    case .automatic, .sidebarbesidedetail, .sidebaroverdetail:
      sidebarItem.isCollapsed = false
      applyPreferredSidebarWidthIfPossible()
    }
    reportDisplayModeSoon()
  }

  private func reportDisplayModeSoon() {
    if reportsDisplayModeSoon { return }
    reportsDisplayModeSoon = true
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.reportsDisplayModeSoon = false
      self.reportDisplayMode()
    }
  }

  private func reportDisplayMode() {
    guard !isCollapsed else { return }
    let nextMode: SplitDisplayMode = sidebarItem.isCollapsed ? .detailonly : .sidebarbesidedetail
    guard nextMode != displayMode else { return }
    displayMode = nextMode
    let currentListeners = Array(displayModeListeners.values)
    for listener in currentListeners {
      do {
        try listener.callSync(nextMode)
      } catch {
        UIErrorHandler.report(error)
      }
    }
  }

  // MARK: - Controllers & Inspector

  private func updateControllersSoon() {
    guard isInWindow else {
      updateControllers(animated: false)
      return
    }
    if updatesControllersSoon { return }
    updatesControllersSoon = true
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.updatesControllersSoon = false
      self.updateControllers(animated: self.isInWindow)
    }
  }

  private func updateControllers(animated: Bool) {
    guard let placeholder = screens.first else { return }
    let panel = screens.dropFirst().prefix(1).map { $0.viewController.viewController }
    let routes = screens.dropFirst(2).map { $0.viewController.viewController }
    let details = Array(routes.dropFirst())

    let sidebarControllers: [NSViewController] = isCollapsed ? [] : Array(routes.prefix(1))
    let secondaryControllers: [NSViewController]
    if isCollapsed {
      secondaryControllers = routes.isEmpty ? [placeholder.viewController.viewController] : routes
    } else {
      secondaryControllers = details.isEmpty ? [placeholder.viewController.viewController] : details
    }

    let targets: [(column: MacStackContainerController, controllers: [NSViewController])] = [
      (primary, sidebarControllers),
      (secondary, secondaryControllers),
      (inspector, panel),
    ]

    // Detach any controller moving between columns before attaching it to its new column.
    for target in targets {
      let taken = targets.filter { $0.column !== target.column }.flatMap { $0.controllers }
      let current = target.column.viewControllers
      let kept = current.filter { controller in !taken.contains { $0 === controller } }
      if kept.count < current.count {
        target.column.setViewControllers(kept, animated: false)
      }
    }

    for target in targets {
      target.column.setViewControllers(target.controllers, animated: animated)
    }
    syncWindowTitleAndToolbar()
  }

  private func updateInspectorSoon() {
    if updatesInspectorSoon { return }
    updatesInspectorSoon = true
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.updatesInspectorSoon = false
      self.updateInspector()
    }
  }

  private func updateInspector() {
    isUpdatingInspectorProgrammatically = true
    defer { isUpdatingInspectorProgrammatically = false }

    if !inspectorVisible {
      dismissInspectorSheetIfNeeded()
      if inspectorItemAdded {
        inspectorItem.isCollapsed = true
      }
      return
    }

    // If narrow / collapsed, show inspector as a sheet so it never crushes the single column.
    if isCollapsed {
      if inspectorItemAdded {
        inspectorItem.isCollapsed = true
      }
      presentInspectorSheetIfNeeded()
      return
    }

    dismissInspectorSheetIfNeeded()
    if !inspectorItemAdded {
      splitController.addSplitViewItem(inspectorItem)
      inspectorItemAdded = true
    }
    inspectorItem.isCollapsed = false
    if let preferredInspectorWidth {
      let totalWidth = splitController.splitView.bounds.width
      let targetWidth = max(180, CGFloat(preferredInspectorWidth))
      if totalWidth > targetWidth + 240, splitController.splitView.subviews.count >= 3 {
        splitController.splitView.setPosition(totalWidth - targetWidth, ofDividerAt: 1)
      }
    }
  }

  private func presentInspectorSheetIfNeeded() {
    guard isInWindow, inspectorSheetWrapper == nil else { return }
    if inspectorItemAdded {
      splitController.removeSplitViewItem(inspectorItem)
      inspectorItemAdded = false
    }
    let sheet = InspectorSheetController()
    sheet.addChild(inspector)
    inspector.view.frame = sheet.view.bounds
    inspector.view.autoresizingMask = [.width, .height]
    sheet.view.addSubview(inspector.view)
    sheet.onDidDisappear = { [weak self] in
      guard let self else { return }
      self.inspectorSheetWrapper = nil
      if self.inspectorVisible {
        self.didCloseInspectorFromUser()
      }
    }
    inspectorSheetWrapper = sheet
    splitController.presentAsSheet(sheet)
  }

  private func dismissInspectorSheetIfNeeded() {
    guard let sheet = inspectorSheetWrapper else { return }
    sheet.onDidDisappear = nil
    inspectorSheetWrapper = nil
    if sheet.presentingViewController != nil {
      splitController.dismiss(sheet)
    }
    inspector.view.removeFromSuperview()
    inspector.removeFromParent()
  }

  private func didCloseInspectorFromUser() {
    inspectorVisible = false
    let currentListeners = Array(inspectorHiddenListeners.values)
    for listener in currentListeners {
      do {
        try listener.callSync()
      } catch {
        UIErrorHandler.report(error)
      }
    }
  }

  private func notifyPop(_ count: Int) {
    guard count > 0 else { return }
    let currentListeners = Array(popListeners.values)
    let countValue = Double(count)
    for listener in currentListeners {
      do {
        try listener.callSync(countValue)
      } catch {
        UIErrorHandler.report(error)
      }
    }
  }
}
