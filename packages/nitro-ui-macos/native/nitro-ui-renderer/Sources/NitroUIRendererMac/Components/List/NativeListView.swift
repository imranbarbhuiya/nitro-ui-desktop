public import AppKit
internal import QuartzCore

/// Read-only runtime metrics exposed for AppKit list diagnostics, benchmarks, and live counters.
public struct NitroListMetrics: Sendable {
  public let totalItemCount: Int
  public let activeCellCount: Int
  public let pooledCellCount: Int
  public var liveCellCount: Int { activeCellCount + pooledCellCount }
  public let isHorizontal: Bool
  public let scrollOffset: CGPoint
  public let maxScrollOffset: CGPoint
  public let contentSize: CGSize
  public let viewportSize: CGSize
  public let visibleRange: ClosedRange<Int>?
  public let isRefreshing: Bool
  public let hasRefreshControl: Bool
  public let blankVisibleRowCount: Int
}

/// Inspects mounted `ListView` instances inside an AppKit view hierarchy.
@MainActor
public enum NitroListDiagnostics {
  public static func inspect(in rootView: NSView) -> [NitroListMetrics] {
    var result: [NitroListMetrics] = []
    collect(in: rootView, into: &result)
    return result
  }

  public static func scrollList(at index: Int, in rootView: NSView, to offset: CGPoint) {
    let lists = findListViews(in: rootView)
    guard index >= 0 && index < lists.count else { return }
    lists[index].scrollView.scrollToOffsetProgrammatically(offset)
  }

  private static func collect(in view: NSView, into result: inout [NitroListMetrics]) {
    if let listView = view as? NativeListView {
      result.append(listView.inspectMetrics())
    }
    for subview in view.subviews {
      collect(in: subview, into: &result)
    }
  }

  private static func findListViews(in view: NSView) -> [NativeListView] {
    var result: [NativeListView] = []
    if let listView = view as? NativeListView {
      result.append(listView)
    }
    for subview in view.subviews {
      result.append(contentsOf: findListViews(in: subview))
    }
    return result
  }
}

final class NativeListView: FlippedView {
  let scrollView = NativeListScrollView(frame: .zero)
  var onLayoutNeeded: (() -> Void)?

  private var refreshPill: NSVisualEffectView?
  private var refreshIndicator: NSProgressIndicator?
  private var refreshOffset: CGFloat = 0
  private var refreshTint: NSColor?
  private(set) var hasRefreshControl = false
  private(set) var isRefreshing = false

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    addSubview(scrollView)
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

  /// AppKit has no native pull-to-refresh gesture. On macOS, `RefreshControl` displays a native
  /// `NSProgressIndicator` overlay while `refreshing` is true without intercepting wheel/trackpad
  /// rubber-band scrolling.
  func updateRefreshIndicator(configured: Bool, refreshing: Bool, offset: CGFloat, tint: NSColor?) {
    hasRefreshControl = configured
    isRefreshing = configured && refreshing
    refreshOffset = offset
    refreshTint = tint

    if !isRefreshing {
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
      createdIndicator.isDisplayedWhenStopped = false
      createdPill.addSubview(createdIndicator)
      addSubview(createdPill)

      refreshPill = createdPill
      refreshIndicator = createdIndicator
      pill = createdPill
      indicator = createdIndicator
    }

    if let tint {
      pill.layer?.borderWidth = 1.5
      pill.layer?.borderColor = tint.withAlphaComponent(0.65).cgColor
    } else {
      pill.layer?.borderWidth = 0
      pill.layer?.borderColor = nil
    }
    pill.isHidden = false
    layoutRefreshIndicator()
    indicator.startAnimation(nil)
  }

  func clearRefreshIndicator() {
    hasRefreshControl = false
    isRefreshing = false
    refreshTint = nil
    refreshIndicator?.stopAnimation(nil)
    refreshPill?.removeFromSuperview()
    refreshPill = nil
    refreshIndicator = nil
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
