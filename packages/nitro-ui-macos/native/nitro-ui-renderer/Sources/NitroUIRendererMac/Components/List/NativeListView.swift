public import AppKit
internal import CoreImage
internal import QuartzCore

/// Read-only runtime metrics exposed for AppKit list diagnostics, benchmarks, and live counters.
@_spi(Testing) public struct NitroListMetrics: Sendable {
  public let totalItemCount: Int
  public let activeCellCount: Int
  public let pooledCellCount: Int
  /// Cells of deleted rows still fading out.
  public let outgoingCellCount: Int
  /// Cell views in the list's document view. Equals active + pooled + outgoing unless a cell leaked.
  public let mountedCellViewCount: Int
  public var liveCellCount: Int { activeCellCount + pooledCellCount }
  public let isHorizontal: Bool
  public let scrollOffset: CGPoint
  public let maxScrollOffset: CGPoint
  public let contentSize: CGSize
  public let viewportSize: CGSize
  public let visibleRange: ClosedRange<Int>?
  public let isRefreshing: Bool
  public let hasRefreshControl: Bool
  /// Rows in view that should show a cell and have none. Collapsed rows don't count.
  public let blankVisibleRowCount: Int
  /// Row renders since the list was created.
  public let rowsBoundCount: Int
  /// Most rows one sync rendered.
  public let mostRowsBoundInOneSync: Int
  /// Syncs that left rows to the next turn of the main run loop because their budget ran out.
  public let deferredSyncCount: Int
  /// Syncs after a scroll or layout that walked the rows in range, instead of finding the range
  /// and its cells unchanged.
  public let fullSyncCount: Int
  /// Times a row changed size in a view's layout request while the list was in the middle of a sync or of a scroll
  /// between two syncs, so that its rows moved on the next turn of the main run loop instead.
  public let postponedRepositionCount: Int
}

/// Inspects mounted `ListView` instances inside an AppKit view hierarchy.
@_spi(Testing) @MainActor
public enum NitroListDiagnostics {
  public static func inspect(in rootView: NSView) -> [NitroListMetrics] {
    var result: [NitroListMetrics] = []
    collect(in: rootView, into: &result)
    return result
  }

  /// Deferred syncs cancelled before they ran, because a data source was cleared or a list
  /// removed, across every list since launch.
  public static var cancelledDeferredSyncCount: Int { NativeListScrollView.cancelledDeferredSyncCount }

  /// The data-source index of the row a list row view shows, or nil for any other view.
  public static func rowIndex(of rowView: NSView) -> Int? {
    (rowView as? NativeListCellView)?.rowIndex
  }

  public static func scrollList(at index: Int, in rootView: NSView, to offset: CGPoint) {
    guard index >= 0 else { return }
    var remaining = index
    guard let target = findListView(in: rootView, remaining: &remaining) else { return }
    target.scrollView.scrollToOffsetProgrammatically(offset)
  }

  /// Dispatches a real trackpad-phased overscroll wheel sequence through `scrollWheel(with:)`
  /// on the target list, exercising the exact pull-to-refresh gesture handler in-process.
  /// `momentum` sends the sequence as post-release momentum instead of a finger gesture.
  public static func triggerTrackpadOverscroll(at index: Int, in rootView: NSView, distance: CGFloat, momentum: Bool = false) -> Bool {
    guard index >= 0 else { return false }
    var remaining = index
    guard let target = findListView(in: rootView, remaining: &remaining) else { return false }
    let scrollView = target.scrollView
    let steps = 4
    let perStep = Int32(ceil(distance / CGFloat(steps)))
    guard let beginCG = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: perStep, wheel2: 0, wheel3: 0),
          let changeCG = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: perStep, wheel2: 0, wheel3: 0),
          let endCG = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: 0, wheel2: 0, wheel3: 0) else {
      return false
    }
    // CGEventField(rawValue: 99) = kCGScrollWheelEventScrollPhase (1=began, 2=changed, 4=ended)
    // CGEventField(rawValue: 88) = kCGScrollWheelEventIsContinuous (1 = trackpad precise deltas)
    let continuousField = CGEventField(rawValue: 88)!
    // CGEventField(rawValue: 123) = kCGScrollWheelEventMomentumPhase (1=began, 2=continued, 3=ended)
    let phaseField = CGEventField(rawValue: momentum ? 123 : 99)!
    beginCG.setIntegerValueField(continuousField, value: 1)
    beginCG.setIntegerValueField(phaseField, value: 1)
    changeCG.setIntegerValueField(continuousField, value: 1)
    changeCG.setIntegerValueField(phaseField, value: 2)
    endCG.setIntegerValueField(continuousField, value: 1)
    endCG.setIntegerValueField(phaseField, value: momentum ? 3 : 4)

    if let event = NSEvent(cgEvent: beginCG) {
      scrollView.scrollWheel(with: event)
    }
    for _ in 1 ..< steps {
      if let event = NSEvent(cgEvent: changeCG) {
        scrollView.scrollWheel(with: event)
      }
    }
    if let event = NSEvent(cgEvent: endCG) {
      scrollView.scrollWheel(with: event)
    }
    return true
  }

  private static func collect(in view: NSView, into result: inout [NitroListMetrics]) {
    if let listView = view as? NativeListView {
      result.append(listView.inspectMetrics())
    }
    for subview in view.subviews {
      collect(in: subview, into: &result)
    }
  }

  private static func findListView(in view: NSView, remaining: inout Int) -> NativeListView? {
    if let listView = view as? NativeListView {
      if remaining == 0 {
        return listView
      }
      remaining -= 1
    }
    for subview in view.subviews {
      if let found = findListView(in: subview, remaining: &remaining) {
        return found
      }
    }
    return nil
  }
}

final class NativeListView: FlippedView {
  let scrollView = NativeListScrollView(frame: .zero)
  var onLayoutNeeded: (() -> Void)?
  var onRefreshTriggered: (() -> Void)?

  private var refreshPill: NSVisualEffectView?
  private var refreshIndicator: NSProgressIndicator?
  private var refreshOffset: CGFloat = 0
  private var refreshTint: NSColor?
  private var appliedRefreshTint: NSColor?
  private var pullProgress: CGFloat = 0
  private(set) var hasRefreshControl = false
  private(set) var isRefreshing = false

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    addSubview(scrollView)
    scrollView.onPullToRefreshProgress = { [weak self] progress in
      self?.updatePullProgress(progress)
    }
    scrollView.onPullToRefreshTriggered = { [weak self] in
      self?.onRefreshTriggered?()
    }
  }

  /// Drops every callback that reaches JS: the row renderer, scroll and refresh callbacks, and layout
  /// requests. The list keeps the rows it shows, but nothing it does afterwards calls the runtime.
  func disconnectFromJS() {
    onLayoutNeeded = nil
    onRefreshTriggered = nil
    scrollView.onScroll = nil
    scrollView.disconnectRenderer()
  }

  override func isAccessibilityElement() -> Bool {
    return !isHidden
  }

  override func accessibilityRole() -> NSAccessibility.Role? {
    return .list
  }

  override func accessibilityChildren() -> [Any]? {
    return scrollView.visibleAccessibilityRowViews()
  }

  override func accessibilityRows() -> [Any]? {
    return scrollView.visibleAccessibilityRowViews()
  }

  /// Every row in the data source that is not collapsed, not only the bound ones, so VoiceOver
  /// reads "row 12 of 60".
  override func accessibilityRowCount() -> Int {
    return scrollView.accessibilityRowCount
  }

  override var isUserInteractionEnabled: Bool {
    didSet {
      scrollView.isUserInteractionEnabled = isUserInteractionEnabled
    }
  }

  override func setFrameSize(_ newSize: NSSize) {
    super.setFrameSize(newSize)
    layoutRefreshIndicator()
    if scrollView.frame.size != newSize {
      onLayoutNeeded?()
    }
  }

  override func layout() {
    super.layout()
    layoutRefreshIndicator()
    if scrollView.frame != bounds {
      onLayoutNeeded?()
    }
  }

  /// Configures macOS trackpad pull-to-refresh overscroll and a native spinning `NSProgressIndicator`
  /// overlay while pulling or refreshing.
  func updateRefreshIndicator(configured: Bool, refreshing: Bool, offset: CGFloat, tint: NSColor?) {
    hasRefreshControl = configured
    isRefreshing = configured && refreshing
    refreshOffset = offset
    refreshTint = tint
    scrollView.isRefreshControlEnabled = configured
    scrollView.isRefreshing = isRefreshing
    if !configured {
      pullProgress = 0
    }
    syncRefreshPill()
  }

  private func updatePullProgress(_ progress: CGFloat) {
    let clamped = min(1, max(0, progress))
    guard abs(pullProgress - clamped) > 0.01 || clamped == 0 || clamped == 1 else { return }
    pullProgress = clamped
    syncRefreshPill()
  }

  private func syncRefreshPill() {
    let shouldShow = hasRefreshControl && (isRefreshing || pullProgress > 0.05)
    if !shouldShow {
      refreshIndicator?.stopAnimation(nil)
      refreshPill?.isHidden = true
      return
    }

    let pill: NSVisualEffectView
    let indicator: NSProgressIndicator
    if let existingPill = refreshPill, let existingIndicator = refreshIndicator {
      pill = existingPill
      indicator = existingIndicator
    } else {
      let createdPill = NSVisualEffectView(frame: NSRect(x: 0, y: 0, width: 32, height: 32))
      createdPill.material = .hudWindow
      createdPill.blendingMode = .withinWindow
      createdPill.state = .active
      createdPill.wantsLayer = true
      createdPill.layer?.cornerRadius = 16
      createdPill.layer?.masksToBounds = true

      let createdIndicator = NSProgressIndicator(frame: NSRect(x: 6, y: 6, width: 20, height: 20))
      createdIndicator.style = .spinning
      createdIndicator.controlSize = .small
      createdIndicator.isDisplayedWhenStopped = true
      createdIndicator.wantsLayer = true
      createdPill.addSubview(createdIndicator)
      addSubview(createdPill)

      refreshPill = createdPill
      refreshIndicator = createdIndicator
      pill = createdPill
      indicator = createdIndicator
    }

    if appliedRefreshTint != refreshTint {
      appliedRefreshTint = refreshTint
      if let filter = refreshTint.flatMap(Self.tintFilter) {
        indicator.layerUsesCoreImageFilters = true
        indicator.contentFilters = [filter]
      } else {
        indicator.contentFilters = []
        indicator.layerUsesCoreImageFilters = false
      }
    }
    pill.isHidden = false
    pill.alphaValue = isRefreshing ? 1 : max(0.25, pullProgress)
    layoutRefreshIndicator()
    if isRefreshing {
      indicator.isIndeterminate = true
      indicator.startAnimation(nil)
    } else {
      indicator.isIndeterminate = false
      indicator.minValue = 0
      indicator.maxValue = 1
      indicator.doubleValue = Double(pullProgress)
      indicator.stopAnimation(nil)
    }
  }

  /// Paints the spinner in one color and keeps its alpha, like `UIRefreshControl.tintColor`.
  /// `NSProgressIndicator` has no tint of its own.
  private static func tintFilter(_ tint: NSColor) -> CIFilter? {
    let color = CIColor(cgColor: tint.cgColor)
    guard let filter = CIFilter(name: "CIFalseColor") else { return nil }
    filter.setValue(color, forKey: "inputColor0")
    filter.setValue(color, forKey: "inputColor1")
    return filter
  }

  func clearRefreshIndicator() {
    hasRefreshControl = false
    isRefreshing = false
    pullProgress = 0
    refreshTint = nil
    scrollView.isRefreshControlEnabled = false
    scrollView.isRefreshing = false
    refreshIndicator?.stopAnimation(nil)
    refreshPill?.removeFromSuperview()
    refreshPill = nil
    refreshIndicator = nil
    appliedRefreshTint = nil
  }

  private func layoutRefreshIndicator() {
    guard let pill = refreshPill, !pill.isHidden else { return }
    let size: CGFloat = 32
    let x = max(0, (bounds.width - size) / 2)
    let y = max(8, refreshOffset + 8)
    NitroAnimationContext.performWithoutImplicitAnimations {
      pill.frame = NSRect(x: x, y: y, width: size, height: size)
    }
  }

  func inspectMetrics() -> NitroListMetrics {
    scrollView.inspectMetrics(hasRefreshControl: hasRefreshControl, isRefreshing: isRefreshing)
  }
}
