internal import AppKit
internal import NitroModules
internal import NitroUIRenderer

final class HybridNavigationScreen: HybridNavigationScreenSpec {
  typealias AllowedChildrenType = any View

  let view = FlippedView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var viewController: any HybridViewControllerSpec {
    fatalError("NavigationScreen is not implemented on macOS yet.")
  }
  var headerShown: Bool {
    get { fatalError("NavigationScreen is not implemented on macOS yet.") }
    set { fatalError("NavigationScreen is not implemented on macOS yet.") }
  }
  var presentation: ScreenPresentation {
    get { fatalError("NavigationScreen is not implemented on macOS yet.") }
    set { fatalError("NavigationScreen is not implemented on macOS yet.") }
  }
  var onAndroidBackPress: (any Callback<(), Void>)? {
    get { fatalError("NavigationScreen is not implemented on macOS yet.") }
    set { fatalError("NavigationScreen is not implemented on macOS yet.") }
  }
  var androidBackTransition: (any Callback<AndroidBackTransitionInput, AndroidBackTransitionFrame>)? {
    get { fatalError("NavigationScreen is not implemented on macOS yet.") }
    set { fatalError("NavigationScreen is not implemented on macOS yet.") }
  }
  var title: String? {
    get { fatalError("NavigationScreen is not implemented on macOS yet.") }
    set { fatalError("NavigationScreen is not implemented on macOS yet.") }
  }
  var headerTintColor: Double? {
    get { fatalError("NavigationScreen is not implemented on macOS yet.") }
    set { fatalError("NavigationScreen is not implemented on macOS yet.") }
  }
  var sharedElementId: String? {
    get { fatalError("NavigationScreen is not implemented on macOS yet.") }
    set { fatalError("NavigationScreen is not implemented on macOS yet.") }
  }
  var tabBarImage: TabBarImage? {
    get { fatalError("NavigationScreen is not implemented on macOS yet.") }
    set { fatalError("NavigationScreen is not implemented on macOS yet.") }
  }
  var tabBarSFSymbol: String? {
    get { fatalError("NavigationScreen is not implemented on macOS yet.") }
    set { fatalError("NavigationScreen is not implemented on macOS yet.") }
  }
  var tabBarBadge: String? {
    get { fatalError("NavigationScreen is not implemented on macOS yet.") }
    set { fatalError("NavigationScreen is not implemented on macOS yet.") }
  }
  var sheetAllowedDetents: [Double]? {
    get { fatalError("NavigationScreen is not implemented on macOS yet.") }
    set { fatalError("NavigationScreen is not implemented on macOS yet.") }
  }
  var sheetInitialDetentIndex: Double? {
    get { fatalError("NavigationScreen is not implemented on macOS yet.") }
    set { fatalError("NavigationScreen is not implemented on macOS yet.") }
  }
  var sheetGrabberVisible: Bool? {
    get { fatalError("NavigationScreen is not implemented on macOS yet.") }
    set { fatalError("NavigationScreen is not implemented on macOS yet.") }
  }
  var sheetCornerRadius: Double? {
    get { fatalError("NavigationScreen is not implemented on macOS yet.") }
    set { fatalError("NavigationScreen is not implemented on macOS yet.") }
  }

  override init() throws {
    throw RuntimeError("NavigationScreen is not implemented on macOS yet.")
  }
}

final class HybridNavigationSharedElement: HybridNavigationSharedElementSpec {
  typealias AllowedChildrenType = any View

  let view = FlippedView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var sharedElementId: String? {
    get { fatalError("NavigationSharedElement is not implemented on macOS yet.") }
    set { fatalError("NavigationSharedElement is not implemented on macOS yet.") }
  }

  override init() throws {
    throw RuntimeError("NavigationSharedElement is not implemented on macOS yet.")
  }
}

final class HybridNavigationSplit: HybridNavigationSplitSpec {
  typealias AllowedChildrenType = any View

  let view = FlippedView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var isCollapsed: Bool {
    fatalError("NavigationSplit is not implemented on macOS yet.")
  }
  var prefersCollapsed: Bool {
    get { fatalError("NavigationSplit is not implemented on macOS yet.") }
    set { fatalError("NavigationSplit is not implemented on macOS yet.") }
  }
  var preferredDisplayMode: SplitDisplayMode {
    get { fatalError("NavigationSplit is not implemented on macOS yet.") }
    set { fatalError("NavigationSplit is not implemented on macOS yet.") }
  }
  var displayMode: SplitDisplayMode {
    fatalError("NavigationSplit is not implemented on macOS yet.")
  }
  var preferredSplitBehavior: SplitBehavior {
    get { fatalError("NavigationSplit is not implemented on macOS yet.") }
    set { fatalError("NavigationSplit is not implemented on macOS yet.") }
  }
  var showsSidebarToggle: Bool {
    get { fatalError("NavigationSplit is not implemented on macOS yet.") }
    set { fatalError("NavigationSplit is not implemented on macOS yet.") }
  }
  var preferredSidebarWidth: Double? {
    get { fatalError("NavigationSplit is not implemented on macOS yet.") }
    set { fatalError("NavigationSplit is not implemented on macOS yet.") }
  }
  var minimumSidebarWidth: Double? {
    get { fatalError("NavigationSplit is not implemented on macOS yet.") }
    set { fatalError("NavigationSplit is not implemented on macOS yet.") }
  }
  var maximumSidebarWidth: Double? {
    get { fatalError("NavigationSplit is not implemented on macOS yet.") }
    set { fatalError("NavigationSplit is not implemented on macOS yet.") }
  }
  var inspectorVisible: Bool {
    get { fatalError("NavigationSplit is not implemented on macOS yet.") }
    set { fatalError("NavigationSplit is not implemented on macOS yet.") }
  }
  var preferredInspectorWidth: Double? {
    get { fatalError("NavigationSplit is not implemented on macOS yet.") }
    set { fatalError("NavigationSplit is not implemented on macOS yet.") }
  }
  var minimumDetailWidth: Double? {
    get { fatalError("NavigationSplit is not implemented on macOS yet.") }
    set { fatalError("NavigationSplit is not implemented on macOS yet.") }
  }

  override init() throws {
    throw RuntimeError("NavigationSplit is not implemented on macOS yet.")
  }

  func attachTo(parent: any HybridViewControllerSpec) throws {
    throw RuntimeError("NavigationSplit is not implemented on macOS yet.")
  }

  func removeFromParent() throws {
    throw RuntimeError("NavigationSplit is not implemented on macOS yet.")
  }

  func addOnCollapsedChangedListener(listener: any Callback<Bool, Void>) throws -> ListenerSubscription {
    throw RuntimeError("NavigationSplit is not implemented on macOS yet.")
  }

  func addOnPopListener(listener: any Callback<Double, Void>) throws -> ListenerSubscription {
    throw RuntimeError("NavigationSplit is not implemented on macOS yet.")
  }

  func restoreScreens() throws {
    throw RuntimeError("NavigationSplit is not implemented on macOS yet.")
  }

  func addOnDisplayModeChangedListener(
    listener: any Callback<SplitDisplayMode, Void>
  ) throws -> ListenerSubscription {
    throw RuntimeError("NavigationSplit is not implemented on macOS yet.")
  }

  func showSidebar() throws {
    throw RuntimeError("NavigationSplit is not implemented on macOS yet.")
  }

  func hideSidebar() throws {
    throw RuntimeError("NavigationSplit is not implemented on macOS yet.")
  }

  func addOnInspectorHiddenListener(listener: any Callback<(), Void>) throws -> ListenerSubscription {
    throw RuntimeError("NavigationSplit is not implemented on macOS yet.")
  }
}

final class HybridNavigationStack: HybridNavigationStackSpec {
  typealias AllowedChildrenType = any View

  let view = FlippedView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  override init() throws {
    throw RuntimeError("NavigationStack is not implemented on macOS yet.")
  }

  func attachTo(parent: any HybridViewControllerSpec) throws {
    throw RuntimeError("NavigationStack is not implemented on macOS yet.")
  }

  func removeFromParent() throws {
    throw RuntimeError("NavigationStack is not implemented on macOS yet.")
  }

  func addOnPopListener(listener: any Callback<Double, Void>) throws -> ListenerSubscription {
    throw RuntimeError("NavigationStack is not implemented on macOS yet.")
  }
}

final class HybridNavigationTabs: HybridNavigationTabsSpec {
  typealias AllowedChildrenType = any View

  let view = FlippedView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var selectedIndex: Double {
    get { fatalError("NavigationTabs is not implemented on macOS yet.") }
    set { fatalError("NavigationTabs is not implemented on macOS yet.") }
  }

  override init() throws {
    throw RuntimeError("NavigationTabs is not implemented on macOS yet.")
  }

  func attachTo(parent: any HybridViewControllerSpec) throws {
    throw RuntimeError("NavigationTabs is not implemented on macOS yet.")
  }

  func removeFromParent() throws {
    throw RuntimeError("NavigationTabs is not implemented on macOS yet.")
  }

  func addOnTabSelectedListener(listener: any Callback<Double, Void>) throws -> ListenerSubscription {
    throw RuntimeError("NavigationTabs is not implemented on macOS yet.")
  }
}
