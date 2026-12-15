internal import AppKit
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer

final class HybridNavigationStack: HybridNavigationStackSpec {
  typealias AllowedChildrenType = HybridNavigationScreen

  private static let toolbarIdentifier = NSToolbar.Identifier("NitroNavigationStackToolbar")
  private static let backItemIdentifier = NSToolbarItem.Identifier("NitroNavigationStackBack")

  private let hostView = NavigatorHostView()
  var view: NSView { hostView }
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private let stackController = MacStackContainerController()
  private let windowToolbar = NavigatorWindowToolbar(
    identifier: toolbarIdentifier,
    delegate: NavigatorToolbarDelegate(backItemIdentifier: backItemIdentifier, hasSidebar: false)
  )
  private var screens: [HybridNavigationScreen] = []
  private var sharedElementIdsByController: [ObjectIdentifier: String] = [:]
  private var presentedModals: [(screen: HybridNavigationScreen, host: SheetHostController)] = []
  private var listeners: [UUID: any Callback<Double, Void>] = [:]
  private var isAttached = false

  override init() throws {
    try super.init()
    windowToolbar.delegate.onBack = { [weak self] in
      _ = self?.stackController.requestPopOne()
    }
    windowToolbar.hostView = hostView
    windowToolbar.demand = { [weak self] in
      self?.toolbarDemand ?? .none
    }
    windowToolbar.applyChrome = { [weak self] in
      self?.applyWindowChrome()
    }
    hostView.onWindowChanged = { [weak self] in
      self?.windowDidChange()
    }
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
    isAttached = true
    updateControllers()
  }

  func removeFromParent() throws {
    for modal in presentedModals.reversed() {
      close(modal)
    }
    presentedModals.removeAll()
    isAttached = false
    // Detach first, so navigators inside the stack leave the window before the toolbar is handed on.
    stackController.view.removeFromSuperview()
    stackController.removeFromParent()
    windowToolbar.update()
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
      configure(presented.host, for: screen)
    }
    syncWindowChrome()
  }

  /// Chrome and sheets need a window, so they are applied, or given up, whenever the stack moves between windows.
  private func windowDidChange() {
    windowToolbar.update()
    if view.window != nil {
      updateModals()
    }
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

  private func parentSizeForSheets() -> NSSize {
    view.window?.contentView?.bounds.size ?? NSSize(width: 680, height: 520)
  }

  private func configure(_ host: SheetHostController, for screen: HybridNavigationScreen) {
    host.applyOptions(
      detentFraction: screen.resolvedSheetDetentFraction,
      parentSize: parentSizeForSheets(),
      grabberVisible: screen.sheetGrabberVisible ?? false,
      cornerRadius: screen.sheetCornerRadius.map { CGFloat($0) }
    )
    host.headerShown = screen.headerShown
    host.headerTitle = screen.title ?? ""
    host.headerTint = screen.headerTint
  }

  private func updateModals() {
    let modals = screens.filter { $0 !== screens.first && $0.presentation == .modal }
    var kept = 0
    for existing in presentedModals {
      if kept == modals.count || existing.screen !== modals[kept] { break }
      kept += 1
    }
    while presentedModals.count > kept {
      close(presentedModals.removeLast())
    }
    // AppKit throws when the view of the presenting view controller is not in a window. A stack whose first state
    // already holds a modal route is in a window before it is attached to its parent, which is when the stack
    // controller's view joins it. The sheet opens then.
    guard stackController.view.window != nil else { return }
    for screen in modals.dropFirst(kept) {
      let host = SheetHostController()
      configure(host, for: screen)
      let childVC = screen.viewController.viewController
      host.addChild(childVC)
      host.attachContentView(childVC.view)
      host.onUserDismiss = { [weak self, weak screen] in
        guard let self, let screen else { return }
        self.userDismissedModal(screen)
      }
      let presenter: NSViewController = presentedModals.last?.host ?? stackController
      presenter.presentAsSheet(host)
      presentedModals.append((screen, host))
    }
  }

  private func close(_ modal: (screen: HybridNavigationScreen, host: SheetHostController)) {
    modal.host.onUserDismiss = nil
    modal.host.presentingViewController?.dismiss(modal.host)
    let content = modal.screen.viewController.viewController
    if content.parent === modal.host {
      content.view.removeFromSuperview()
      content.removeFromParent()
    }
  }

  /// The user closed a sheet: close it and every sheet above it, then tell JavaScript those routes are gone.
  private func userDismissedModal(_ screen: HybridNavigationScreen) {
    guard let modalIndex = presentedModals.firstIndex(where: { $0.screen === screen }),
          let screenIndex = screens.firstIndex(where: { $0 === screen }) else {
      return
    }
    for modal in presentedModals[modalIndex...].reversed() {
      close(modal)
    }
    presentedModals.removeLast(presentedModals.count - modalIndex)
    let removed = Array(screens.dropFirst(screenIndex))
    for item in removed { item.parentReference = nil }
    screens.removeLast(removed.count)
    notifyPop(removed.count)
  }

  private var topScreen: HybridNavigationScreen? {
    stackController.topViewController.flatMap { topVC in
      screens.first(where: { $0.viewController.viewController === topVC })
    }
  }

  private var canGoBack: Bool {
    stackController.viewControllers.count > 1 && (topScreen?.headerShown ?? true)
  }

  /// A stack shows Back when it can go back, and the top screen's title while that screen has a header.
  /// A stack on its first screen with the header hidden leaves the toolbar to others.
  private var toolbarDemand: NavigatorWindowToolbar.Demand {
    guard isAttached, let topScreen else { return .none }
    if canGoBack { return .buttons }
    if topScreen.headerShown || stackController.viewControllers.count > 1 { return .title }
    return .none
  }

  private func syncWindowChrome() {
    windowToolbar.update()
  }

  private func applyWindowChrome() {
    let delegate = windowToolbar.delegate
    delegate.showsBackButton = canGoBack
    delegate.headerTint = topScreen?.headerTint
    windowToolbar.reloadItems()
    if let topScreen, !topScreen.headerShown {
      windowToolbar.setTitle("")
    } else {
      windowToolbar.setTitle(topScreen?.title.flatMap { $0.isEmpty ? nil : $0 })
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
