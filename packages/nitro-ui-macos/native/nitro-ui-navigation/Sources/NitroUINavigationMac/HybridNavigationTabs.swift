internal import AppKit
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer

private final class NitroTabViewController: NSTabViewController {
  var onSelectedIndexChanged: ((Int) -> Void)?
  /// The user picked the tab that is already selected, which `tabView(_:didSelect:)` doesn't report.
  var onSelectedTabPressed: ((Int) -> Void)?

  private var control: NSSegmentedControl?
  private weak var controlTarget: AnyObject?
  private var controlAction: Selector?

  override func viewWillAppear() {
    super.viewWillAppear()
    guard control == nil, let control = Self.segmentedControl(in: view) else { return }
    self.control = control
    controlTarget = control.target
    controlAction = control.action
    control.target = self
    control.action = #selector(segmentPressed(_:))
  }

  @objc private func segmentPressed(_ sender: NSSegmentedControl) {
    if sender.selectedSegment == selectedTabViewItemIndex {
      onSelectedTabPressed?(sender.selectedSegment)
    } else if let controlAction {
      NSApp.sendAction(controlAction, to: controlTarget, from: sender)
    }
  }

  static func segmentedControl(in view: NSView) -> NSSegmentedControl? {
    if let control = view as? NSSegmentedControl { return control }
    // The tab view holds the screens, which can have segmented controls of their own.
    if view is NSTabView { return nil }
    return view.subviews.lazy.compactMap { segmentedControl(in: $0) }.first
  }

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
  private var itemsByScreen: [ObjectIdentifier: NSTabViewItem] = [:]
  private var listeners: [UUID: any Callback<Double, Void>] = [:]
  private var programmaticUpdateDepth = 0

  var selectedIndex: Double = 0 {
    didSet { updateSelection() }
  }

  // AppKit draws the labels and icons of its segmented tab control in system colors, so these two have no effect.
  var tabBarActiveTintColor: Double?
  var tabBarInactiveTintColor: Double?

  var tabBarBackgroundColor: Double? {
    didSet { needsColorsUpdate = true }
  }

  var tabBarActiveIndicatorColor: Double? {
    didSet { needsColorsUpdate = true }
  }

  private var needsColorsUpdate = false

  func afterUpdate() throws {
    guard needsColorsUpdate else { return }
    needsColorsUpdate = false
    try updateColors()
  }

  private func updateColors() throws {
    let background = try tabBarBackgroundColor.map(NSColor.init(rgba:))
    // The strip with the tab control is transparent, and screens cover the rest of this view.
    view.setSystemBackgroundColor(background ?? .windowBackgroundColor)
    let indicator = try tabBarActiveIndicatorColor.map(NSColor.init(rgba:))
    NitroTabViewController.segmentedControl(in: tabController.view)?.selectedSegmentBezelColor = indicator
  }

  override init() throws {
    try super.init()
    view.setSystemBackgroundColor(.windowBackgroundColor)
    tabController.tabStyle = .segmentedControlOnTop
    tabController.onSelectedIndexChanged = { [weak self] index in
      self?.didSelectTab(index)
    }
    tabController.onSelectedTabPressed = { [weak self] index in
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
    try updateColors()
    updateSelection()
  }

  func removeFromParent() throws {
    tabController.view.removeFromSuperview()
    tabController.removeFromParent()
  }

  func appendChild(child: any HybridViewSpec) throws {
    guard let screen = child as? HybridNavigationScreen else {
      throw RuntimeError("A tab navigator only accepts navigation screens.")
    }
    performProgrammaticUpdate {
      let key = ObjectIdentifier(screen)
      if let existing = itemsByScreen[key] {
        screens.removeAll { $0 === screen }
        tabController.removeTabViewItem(existing)
      }
      screens.append(screen)
      screen.parentReference = self
      let item = tabItem(for: screen)
      configureTabItem(item, for: screen)
      tabController.addTabViewItem(item)
      applySelection()
    }
  }

  func insertBefore(child: any HybridViewSpec, beforeChild: any HybridViewSpec) throws {
    if child === beforeChild { return }
    guard let screen = child as? HybridNavigationScreen else {
      throw RuntimeError("A tab navigator only accepts navigation screens.")
    }
    guard screens.contains(where: { $0 === beforeChild }) else {
      throw RuntimeError("The screen to insert before is not in these tabs.")
    }
    performProgrammaticUpdate {
      let key = ObjectIdentifier(screen)
      if let existing = itemsByScreen[key] {
        screens.removeAll { $0 === screen }
        tabController.removeTabViewItem(existing)
      }
      guard let index = screens.firstIndex(where: { $0 === beforeChild }) else { return }
      screens.insert(screen, at: index)
      screen.parentReference = self
      let item = tabItem(for: screen)
      configureTabItem(item, for: screen)
      tabController.insertTabViewItem(item, at: index)
      applySelection()
    }
  }

  func removeChild(child: any HybridViewSpec) throws {
    performProgrammaticUpdate {
      let key = ObjectIdentifier(child)
      if let existing = itemsByScreen.removeValue(forKey: key) {
        tabController.removeTabViewItem(existing)
      }
      screens.removeAll { $0 === child }
      child.parentReference = nil
      applySelection()
    }
  }

  func addOnTabSelectedListener(listener: any Callback<Double, Void>) throws -> ListenerSubscription {
    let id = UUID()
    listeners[id] = listener
    return ListenerSubscription(remove: .native { [weak self] in
      self?.listeners.removeValue(forKey: id)
    })
  }

  func screenMetadataChanged(_ screen: HybridNavigationScreen) {
    guard let item = itemsByScreen[ObjectIdentifier(screen)] else {
      return
    }
    configureTabItem(item, for: screen)
  }

  private func tabItem(for screen: HybridNavigationScreen) -> NSTabViewItem {
    let key = ObjectIdentifier(screen)
    if let existing = itemsByScreen[key] {
      return existing
    }
    let created = NSTabViewItem(viewController: screen.viewController.viewController)
    itemsByScreen[key] = created
    return created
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

  private func performProgrammaticUpdate(_ body: () -> Void) {
    programmaticUpdateDepth += 1
    defer { programmaticUpdateDepth -= 1 }
    body()
  }

  private func updateSelection() {
    performProgrammaticUpdate {
      applySelection()
    }
  }

  private func applySelection() {
    guard let idx = Int(exactly: selectedIndex), idx >= 0, idx < tabController.tabViewItems.count else { return }
    if tabController.selectedTabViewItemIndex == idx { return }
    tabController.selectedTabViewItemIndex = idx
  }

  private func didSelectTab(_ index: Int) {
    guard programmaticUpdateDepth == 0 else { return }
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
