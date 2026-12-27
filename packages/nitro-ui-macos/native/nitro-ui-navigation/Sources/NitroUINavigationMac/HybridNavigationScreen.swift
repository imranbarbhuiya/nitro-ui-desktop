internal import AppKit
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer

final class HybridNavigationScreen: HybridNavigationScreenSpec {
  typealias AllowedChildrenType = any View

  let layoutNode = LayoutNode()
  weak var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []
  let viewController: any HybridViewControllerSpec
  var view: NSView { return viewController.viewController.view }

  private(set) var headerTint: NSColor?
  private(set) var resolvedTabImage: NSImage?
  private var needsHeaderTintUpdate = false
  private var needsSheetUpdate = false
  private var needsTabBarIconUpdate = false

  override init() throws {
    viewController = try HybridViewController()
    try super.init()
    (view as? FlippedView)?.setSystemBackgroundColor(.windowBackgroundColor)
  }

  /// Whether the screen paints the window background behind its content. A split's sidebar turns it off.
  var fillsBackground = true {
    didSet {
      guard fillsBackground != oldValue else { return }
      (view as? FlippedView)?.setSystemBackgroundColor(fillsBackground ? .windowBackgroundColor : nil)
    }
  }

  var onAndroidBackPress: (any Callback<(), Void>)? {
    get { nil }
    set {}
  }

  var androidBackTransition: (any Callback<AndroidBackTransitionInput, AndroidBackTransitionFrame>)? {
    get { nil }
    set {}
  }

  var headerShown = true {
    didSet {
      notifyParentScreenMetadataChanged()
    }
  }

  var presentation: ScreenPresentation = .card

  var title: String? {
    get { return viewController.viewController.title }
    set {
      viewController.viewController.title = newValue
      notifyParentScreenMetadataChanged()
    }
  }

  var headerTintColor: Double? {
    didSet { needsHeaderTintUpdate = true }
  }

  var sharedElementId: String?

  var tabBarImage: TabBarImage? {
    didSet { needsTabBarIconUpdate = true }
  }

  var tabBarSFSymbol: String? {
    didSet { needsTabBarIconUpdate = true }
  }

  var tabBarBadge: String? {
    didSet { notifyParentScreenMetadataChanged() }
  }

  var sheetAllowedDetents: [Double]? {
    didSet { needsSheetUpdate = true }
  }

  var sheetInitialDetentIndex: Double? {
    didSet { needsSheetUpdate = true }
  }

  var sheetGrabberVisible: Bool? {
    didSet { needsSheetUpdate = true }
  }

  var sheetCornerRadius: Double? {
    didSet { needsSheetUpdate = true }
  }

  func afterUpdate() throws {
    if needsHeaderTintUpdate {
      needsHeaderTintUpdate = false
      try updateHeaderTint()
    }
    if needsSheetUpdate {
      needsSheetUpdate = false
      try validateSheetOptions()
    }
    if needsTabBarIconUpdate {
      needsTabBarIconUpdate = false
      try updateTabBarIcon()
    }
  }

  func setFrame(frame: Frame) throws {
    // AppKit's split/stack/tab controller positions the screen root. Starlight positions its children.
  }

  private func updateHeaderTint() throws {
    if let headerTintColor {
      guard let rgba = UInt32(exactly: headerTintColor) else {
        throw RuntimeError("Invalid header tint color.")
      }
      headerTint = NSColor(rgba: rgba)
    } else {
      headerTint = nil
    }
    notifyParentScreenMetadataChanged()
  }

  private var sheetDetents: [Double]? {
    guard let detents = sheetAllowedDetents, !detents.isEmpty else { return nil }
    return detents
  }

  var resolvedSheetDetentFraction: CGFloat {
    guard let detents = sheetDetents, !detents.isEmpty else { return 0.72 }
    guard let idx = Int(exactly: sheetInitialDetentIndex ?? 0) else { return CGFloat(detents[0]) }
    if idx == -1 {
      return CGFloat(detents.last ?? 0.72)
    }
    if detents.indices.contains(idx) {
      return CGFloat(detents[idx])
    }
    return CGFloat(detents[0])
  }

  private func validateSheetOptions() throws {
    let detents = sheetDetents ?? [1]
    if detents != detents.sorted() {
      throw RuntimeError("sheetAllowedDetents must go from lowest to highest.")
    }
    if detents.contains(where: { $0 <= 0 || $0 > 1 }) {
      throw RuntimeError("sheetAllowedDetents heights must be above 0 and at most 1.")
    }
    if let index = sheetInitialDetentIndex, index != -1 {
      guard let position = Int(exactly: index), detents.indices.contains(position) else {
        throw RuntimeError("sheetInitialDetentIndex \(index) is out of range for \(detents.count) sheet heights.")
      }
    }
    notifyParentScreenMetadataChanged()
  }

  private func updateTabBarIcon() throws {
    if let symbol = tabBarSFSymbol {
      guard let image = NSImage(systemSymbolName: symbol, accessibilityDescription: title) else {
        throw RuntimeError("No SF Symbol named \"\(symbol)\" found.")
      }
      resolvedTabImage = image
      notifyParentScreenMetadataChanged()
      return
    }
    switch tabBarImage {
    case .first(let image):
      resolvedTabImage = image.nsImage
      notifyParentScreenMetadataChanged()
    case .second(let loader):
      try loadTabBarIcon(from: loader)
    case nil:
      resolvedTabImage = nil
      notifyParentScreenMetadataChanged()
    }
  }

  private func loadTabBarIcon(from loader: any HybridImageLoaderSpec) throws {
    let promise = try loader.loadImage()
    Task { @MainActor [weak self] in
      do {
        let image = try await promise.await()
        guard let self, self.isTabBarIcon(loader) else { return }
        self.resolvedTabImage = image.nsImage
        self.notifyParentScreenMetadataChanged()
      } catch {
        UIErrorHandler.reportAssetFailure(error)
      }
    }
  }

  private func isTabBarIcon(_ loader: any HybridImageLoaderSpec) -> Bool {
    guard tabBarSFSymbol == nil else { return false }
    switch tabBarImage {
    case .second(let current):
      return current === loader
    case .first, nil:
      return false
    }
  }

  private func notifyParentScreenMetadataChanged() {
    (parentReference as? HybridNavigationSplit)?.screenMetadataChanged(self)
    (parentReference as? HybridNavigationStack)?.screenMetadataChanged(self)
    (parentReference as? HybridNavigationTabs)?.screenMetadataChanged(self)
  }
}
