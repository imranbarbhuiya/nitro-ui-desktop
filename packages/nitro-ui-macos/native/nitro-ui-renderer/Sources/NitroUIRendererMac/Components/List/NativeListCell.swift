internal import AppKit
internal import NitroLayout

final class NativeListCellView: FlippedView {
  /// The bound row's index in the data source.
  var rowIndex = 0
  weak var listScrollView: NativeListScrollView?
  override func isAccessibilityElement() -> Bool {
    return !isHidden
  }

  override func accessibilityRole() -> NSAccessibility.Role? {
    return .row
  }

  override func accessibilityChildren() -> [Any]? {
    return NSAccessibility.unignoredChildren(from: subviews)
  }

  /// The row's position among the rows that show: collapsed rows before it don't count.
  override func accessibilityIndex() -> Int {
    return listScrollView?.accessibilityRowIndex(ofRow: rowIndex) ?? rowIndex
  }
}

final class NativeListCell {
  let cellId: Double
  let itemType: String
  let cellView: NativeListCellView
  let container: HybridView
  let contentHost: NativeListContentView

  var itemId: String?
  var boundIndex: Int? {
    didSet {
      if let boundIndex {
        cellView.rowIndex = boundIndex
      }
    }
  }
  var boundVersion: Double?
  var boundCrossAxisSize: CGFloat = -1
  var boundExplicitWidth: Double?
  var boundExplicitHeight: Double?
  private var appliedConstraintWidth: Double?
  private var appliedConstraintHeight: Double?
  private var hasAppliedConstraints = false
  weak var scrollView: NativeListScrollView?

  init(cellId: Double, itemType: String) {
    self.cellId = cellId
    self.itemType = itemType
    self.cellView = NativeListCellView(frame: .zero)
    let host = NativeListContentView(frame: .zero)
    self.contentHost = host
    self.container = HybridView(view: host)
    host.cell = self
    cellView.addSubview(host)
  }

  func setLayoutConstraints(width: Double?, height: Double?) {
    if hasAppliedConstraints && appliedConstraintWidth == width && appliedConstraintHeight == height {
      return
    }
    hasAppliedConstraints = true
    appliedConstraintWidth = width
    appliedConstraintHeight = height

    let node = container.layoutNode.ref
    var size = contentHost.frame.size
    if let width {
      NLSetWidth(node, Float(width), NLPoint)
      size.width = CGFloat(width)
    } else {
      NLSetWidth(node, .nan, NLPoint)
    }
    if let height {
      NLSetHeight(node, Float(height), NLPoint)
      size.height = CGFloat(height)
    } else {
      NLSetHeight(node, .nan, NLPoint)
    }
    if contentHost.frame.size != size || contentHost.frame.origin != .zero {
      NitroAnimationContext.performWithoutImplicitAnimations {
        self.contentHost.frame = NSRect(origin: .zero, size: size)
      }
    }
  }

  func contentSizeChanged(from previousSize: CGSize, to size: CGSize) {
    scrollView?.contentSizeChanged(in: self, from: previousSize, to: size)
  }

  func resetForReuse() {
    itemId = nil
    boundIndex = nil
    boundVersion = nil
    boundCrossAxisSize = -1
    boundExplicitWidth = nil
    boundExplicitHeight = nil
    cellView.alphaValue = 1
    cellView.isHidden = true
  }

  func dispose() {
    scrollView = nil
    contentHost.cell = nil
    cellView.removeFromSuperview()
  }
}
