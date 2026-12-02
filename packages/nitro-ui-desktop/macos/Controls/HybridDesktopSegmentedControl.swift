internal import AppKit
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer

final class HybridDesktopSegmentedControl: HybridNativeDesktopSegmentedControlSpec {
  typealias AllowedChildrenType = Never

  let view: DesktopControlHostView<NSSegmentedControl>
  let layoutNode: LayoutNode
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private let segmented: NSSegmentedControl
  private let actionProxy = ControlActionProxy()
  private var onSelectListener: (any Callback<(Double, String), Void>)?
  private var onSelectedIndicesChangeListener: (any Callback<[Double], Void>)?
  private var stateGeneration: UInt64 = 0

  var segments: [SegmentedSegment] = [] {
    didSet {
      rebuildSegments()
    }
  }

  var selectedIndex: Double = -1 {
    didSet {
      stateGeneration &+= 1
      applySelection()
    }
  }

  var selectedIndices: [Double] = [] {
    didSet {
      stateGeneration &+= 1
      applySelection()
    }
  }

  var trackingMode: SegmentedTrackingMode = .selectone {
    didSet {
      applyTrackingMode()
      applySelection()
    }
  }

  var disabled: Bool = false {
    didSet {
      segmented.isEnabled = !disabled
    }
  }

  var controlSize: ControlSize = .regular {
    didSet {
      guard controlSize != oldValue else { return }
      let nsSize = DesktopControlHelpers.toNSControlSize(controlSize)
      segmented.controlSize = nsSize
      segmented.font = DesktopControlHelpers.systemFont(for: controlSize)
      layoutNode.markDirty()
    }
  }

  var tintColor: Double? = nil {
    didSet {
      segmented.selectedSegmentBezelColor = DesktopControlHelpers.nsColor(from: tintColor)
    }
  }

  var tooltip: String? = nil {
    didSet {
      segmented.toolTip = tooltip
    }
  }

  var accessibilityLabel: String? = nil {
    didSet {
      segmented.setAccessibilityLabel(accessibilityLabel)
    }
  }

  override init() throws {
    let control = NSSegmentedControl()
    control.segmentStyle = .automatic
    control.segmentDistribution = .fit
    self.segmented = control
    self.view = DesktopControlHostView(control: control)
    self.layoutNode = DesktopControlHelpers.makeMeasuredLayoutNode {
      let fit = control.fittingSize
      return CGSize(width: max(fit.width, 32), height: max(fit.height, 22))
    }
    try super.init()

    actionProxy.onAction = { [weak self] _ in
      self?.handleAction()
    }
    control.target = actionProxy
    control.action = #selector(ControlActionProxy.handleAction(_:))
    applyTrackingMode()
  }

  deinit {
    dispose()
  }

  func setOnSelect(listener: (any Callback<(Double, String), Void>)?) throws {
    onSelectListener = listener
  }

  func setOnSelectedIndicesChange(listener: (any Callback<[Double], Void>)?) throws {
    onSelectedIndicesChangeListener = listener
  }

  func dispose() {
    onSelectListener = nil
    onSelectedIndicesChangeListener = nil
    actionProxy.onAction = nil
    segmented.target = nil
    segmented.action = nil
  }

  private func applyTrackingMode() {
    switch trackingMode {
    case .selectone:
      segmented.trackingMode = .selectOne
    case .selectany:
      segmented.trackingMode = .selectAny
    case .momentary:
      segmented.trackingMode = .momentary
    }
  }

  private func rebuildSegments() {
    segmented.segmentCount = segments.count
    for (idx, seg) in segments.enumerated() {
      segmented.setLabel(seg.label ?? "", forSegment: idx)
      if let img = DesktopControlHelpers.sfSymbol(seg.symbolName, description: seg.label ?? seg.id) {
        segmented.setImage(img, forSegment: idx)
        segmented.setImageScaling(.scaleProportionallyDown, forSegment: idx)
      } else {
        segmented.setImage(nil, forSegment: idx)
      }
      segmented.setToolTip(seg.tooltip, forSegment: idx)
      segmented.setEnabled(!(seg.disabled ?? false), forSegment: idx)
      if let width = seg.width, width > 0 {
        segmented.setWidth(CGFloat(width), forSegment: idx)
      } else {
        segmented.setWidth(0, forSegment: idx)
      }
    }
    applySelection()
    layoutNode.markDirty()
  }

  private func applySelection() {
    DesktopControlHelpers.applyWithoutAnimation {
      let count = self.segmented.segmentCount
      guard count > 0 else { return }
      switch self.trackingMode {
      case .selectone:
        let idx = Int(self.selectedIndex)
        if idx >= 0 && idx < count {
          self.segmented.selectedSegment = idx
        } else {
          for i in 0 ..< count {
            self.segmented.setSelected(false, forSegment: i)
          }
        }
      case .selectany:
        let active = Set(self.selectedIndices.map { Int($0) })
        for i in 0 ..< count {
          self.segmented.setSelected(active.contains(i), forSegment: i)
        }
      case .momentary:
        for i in 0 ..< count {
          self.segmented.setSelected(false, forSegment: i)
        }
      }
    }
  }

  private func handleAction() {
    guard !disabled else {
      applySelection()
      return
    }
    let clickedIndex = segmented.selectedSegment
    guard clickedIndex >= 0, clickedIndex < segments.count else {
      applySelection()
      return
    }
    let segmentId = segments[clickedIndex].id
    var nextIndices: [Double] = []
    for i in 0 ..< segmented.segmentCount where segmented.isSelected(forSegment: i) {
      nextIndices.append(Double(i))
    }

    let expectedGeneration = stateGeneration
    if let onSelectListener {
      do {
        try onSelectListener.callSync(Double(clickedIndex), segmentId)
      } catch {
        DesktopErrorHandler.report(error)
      }
    }
    if trackingMode == .selectany, let onSelectedIndicesChangeListener {
      do {
        try onSelectedIndicesChangeListener.callSync(nextIndices)
      } catch {
        DesktopErrorHandler.report(error)
      }
    }
    if stateGeneration == expectedGeneration {
      applySelection()
    }
  }
}
