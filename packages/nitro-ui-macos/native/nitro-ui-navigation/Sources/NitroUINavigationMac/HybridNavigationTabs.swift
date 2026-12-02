internal import AppKit
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer

private final class NitroTabViewController: NSTabViewController {
  var onSelectedIndexChanged: ((Int) -> Void)?

  override func tabView(_ tabView: NSTabView, didSelect tabViewItem: NSTabViewItem?) {
    super.tabView(tabView, didSelect: tabViewItem)
    guard let tabViewItem else { return }
    let index = tabView.indexOfTabViewItem(tabViewItem)
    if index >= 0 {
      onSelectedIndexChanged?(index)
    }
  }
}

final class HybridNavigationTabs: HybridNavigationTabsSpec {
  typealias AllowedChildrenType = HybridNavigationScreen

  let view = FlippedView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private let tabController = NitroTabViewController()
  private var screens: [HybridNavigationScreen] = []
  private var listeners: [UUID: any Callback<Double, Void>] = [:]
  private var isUpdatingProgrammatically = false

  var selectedIndex: Double = 0 {
    didSet { updateSelection() }
  }

  override init() throws {
    try super.init()
    tabController.tabStyle = .segmentedControlOnTop
    tabController.onSelectedIndexChanged = { [weak self] index in
      self?.didSelectTab(index)
    }
  }

  func attachTo(parent: any HybridViewControllerSpec) throws {
    let parentController = parent.viewController
    if tabController.parent !== parentController {
      tabController.removeFromParent()
      parentController.addChild(tabController)
    }
    tabController.view.frame = view.bounds
    tabController.view.autoresizingMask = [.width, .height]
    if tabController.view.superview !== view {
      view.addSubview(tabController.view)
    }
  }

  func removeFromParent() throws {
    tabController.view.removeFromSuperview()
    tabController.removeFromParent()
  }

  func appendChild(child: any HybridViewSpec) throws {
    guard let screen = child as? HybridNavigationScreen else {
      throw RuntimeError("A tab navigator only accepts navigation screens.")
    }
    screens.removeAll { $0 === screen }
    screens.append(screen)
    screen.parentReference = self
    updateControllers()
  }

  func insertBefore(child: any HybridViewSpec, beforeChild: any HybridViewSpec) throws {
    if child === beforeChild { return }
    guard let screen = child as? HybridNavigationScreen else {
      throw RuntimeError("A tab navigator only accepts navigation screens.")
    }
    screens.removeAll { $0 === screen }
    guard let index = screens.firstIndex(where: { $0 === beforeChild }) else {
      throw RuntimeError("The screen to insert before is not in these tabs.")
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

  func addOnTabSelectedListener(listener: any Callback<Double, Void>) throws -> ListenerSubscription {
    let id = UUID()
    listeners[id] = listener
    return ListenerSubscription(remove: .native { [weak self] in
      self?.listeners.removeValue(forKey: id)
    })
  }

  func screenMetadataChanged(_ screen: HybridNavigationScreen) {
    guard let index = screens.firstIndex(where: { $0 === screen }),
          index < tabController.tabViewItems.count else {
      return
    }
    configureTabItem(tabController.tabViewItems[index], for: screen)
  }

  private func updateControllers() {
    isUpdatingProgrammatically = true
    defer { isUpdatingProgrammatically = false }

    let items: [NSTabViewItem] = screens.map { screen in
      let item = NSTabViewItem(viewController: screen.viewController.viewController)
      configureTabItem(item, for: screen)
      return item
    }
    tabController.tabViewItems = items
    updateSelection()
  }

  private func configureTabItem(_ item: NSTabViewItem, for screen: HybridNavigationScreen) {
    let baseTitle = screen.title ?? ""
    if let badge = screen.tabBarBadge, !badge.isEmpty {
      item.label = baseTitle.isEmpty ? badge : "\(baseTitle) (\(badge))"
    } else {
      item.label = baseTitle
    }
    item.image = screen.resolvedTabImage
  }

  private func updateSelection() {
    let idx = Int(selectedIndex)
    guard idx >= 0, idx < tabController.tabViewItems.count else { return }
    if tabController.selectedTabViewItemIndex == idx { return }
    isUpdatingProgrammatically = true
    tabController.selectedTabViewItemIndex = idx
    isUpdatingProgrammatically = false
  }

  private func didSelectTab(_ index: Int) {
    guard !isUpdatingProgrammatically else { return }
    let currentListeners = Array(listeners.values)
    let indexValue = Double(index)
    for listener in currentListeners {
      do {
        try listener.callSync(indexValue)
      } catch {
        UIErrorHandler.report(error)
      }
    }
  }
}
