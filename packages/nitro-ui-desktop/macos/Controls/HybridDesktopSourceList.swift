internal import AppKit
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer

private let sourceListPasteboardType = NSPasteboard.PasteboardType("dev.nitro.sourcelist.item-id")

private final class SourceListNode: NSObject {
  let item: SourceListItem
  var children: [SourceListNode] = []

  init(item: SourceListItem) {
    self.item = item
    super.init()
  }
}

private final class NitroSourceListOutlineView: NSOutlineView {
  var contextMenuProvider: ((Int) -> NSMenu?)?

  override func menu(for event: NSEvent) -> NSMenu? {
    let point = convert(event.locationInWindow, from: nil)
    let clickedRow = row(at: point)
    guard clickedRow >= 0 else { return nil }
    return contextMenuProvider?(clickedRow)
  }
}

private final class SourceListDelegateProxy: NSObject, NSOutlineViewDataSource, NSOutlineViewDelegate {
  weak var owner: HybridDesktopSourceList?

  func outlineView(_ outlineView: NSOutlineView, numberOfChildrenOfItem item: Any?) -> Int {
    guard let owner else { return 0 }
    if let node = item as? SourceListNode {
      return node.children.count
    }
    return owner.rootNodes.count
  }

  func outlineView(_ outlineView: NSOutlineView, child index: Int, ofItem item: Any?) -> Any {
    guard let owner else { return NSObject() }
    if let node = item as? SourceListNode {
      return node.children[index]
    }
    return owner.rootNodes[index]
  }

  func outlineView(_ outlineView: NSOutlineView, isItemExpandable item: Any) -> Bool {
    guard let node = item as? SourceListNode else { return false }
    return !node.children.isEmpty
  }

  func outlineView(_ outlineView: NSOutlineView, isGroupItem item: Any) -> Bool {
    guard let node = item as? SourceListNode else { return false }
    return node.item.isSection == true
  }

  func outlineView(_ outlineView: NSOutlineView, shouldSelectItem item: Any) -> Bool {
    guard let owner, !owner.disabled, let node = item as? SourceListNode else { return false }
    if node.item.isSection == true || node.item.disabled == true {
      return false
    }
    return true
  }

  func outlineView(_ outlineView: NSOutlineView, viewFor tableColumn: NSTableColumn?, item: Any) -> NSView? {
    guard let owner, let node = item as? SourceListNode else { return nil }
    return owner.makeCellView(for: node, in: outlineView)
  }

  func outlineView(_ outlineView: NSOutlineView, heightOfRowByItem item: Any) -> CGFloat {
    guard let node = item as? SourceListNode else { return 28 }
    if node.item.isSection == true {
      return 22
    }
    return 28
  }

  func outlineViewSelectionDidChange(_ notification: Notification) {
    owner?.handleOutlineSelectionDidChange()
  }

  func outlineViewItemDidExpand(_ notification: Notification) {
    if let node = notification.userInfo?["NSObject"] as? SourceListNode {
      owner?.handleToggleExpand(id: node.item.id, expanded: true)
    }
  }

  func outlineViewItemDidCollapse(_ notification: Notification) {
    if let node = notification.userInfo?["NSObject"] as? SourceListNode {
      owner?.handleToggleExpand(id: node.item.id, expanded: false)
    }
  }

  // MARK: - Type Select

  func outlineView(
    _ outlineView: NSOutlineView,
    typeSelectStringFor tableColumn: NSTableColumn?,
    item: Any
  ) -> String? {
    guard let node = item as? SourceListNode, node.item.isSection != true else { return nil }
    return node.item.label
  }

  // MARK: - Drag Reorder

  func outlineView(_ outlineView: NSOutlineView, pasteboardWriterForItem item: Any) -> (any NSPasteboardWriting)? {
    guard let owner, owner.reorderable, !owner.disabled,
          let node = item as? SourceListNode,
          node.item.isSection != true else {
      return nil
    }
    let pbItem = NSPasteboardItem()
    pbItem.setString(node.item.id, forType: sourceListPasteboardType)
    return pbItem
  }

  func outlineView(
    _ outlineView: NSOutlineView,
    validateDrop info: any NSDraggingInfo,
    proposedItem item: Any?,
    proposedChildIndex index: Int
  ) -> NSDragOperation {
    guard let owner, owner.reorderable, !owner.disabled else { return [] }
    guard info.draggingPasteboard.string(forType: sourceListPasteboardType) != nil else { return [] }
    if index == NSOutlineViewDropOnItemIndex {
      return []
    }
    return .move
  }

  func outlineView(
    _ outlineView: NSOutlineView,
    acceptDrop info: any NSDraggingInfo,
    item: Any?,
    childIndex index: Int
  ) -> Bool {
    guard let owner, owner.reorderable, !owner.disabled,
          let draggedId = info.draggingPasteboard.string(forType: sourceListPasteboardType) else {
      return false
    }
    let newParentId = (item as? SourceListNode)?.item.id
    let targetIndex = max(0, index)
    owner.handleReorder(itemId: draggedId, newParentId: newParentId, newIndex: targetIndex)
    return true
  }
}

final class HybridDesktopSourceList: HybridNativeDesktopSourceListSpec {
  typealias AllowedChildrenType = Never

  let view: DesktopControlHostView<NSScrollView>
  let layoutNode: LayoutNode
  weak var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private let scrollView: NSScrollView
  private let outlineView: NitroSourceListOutlineView
  private let delegateProxy = SourceListDelegateProxy()

  fileprivate var rootNodes: [SourceListNode] = []
  private var nodesById: [String: SourceListNode] = [:]

  private var onSelectListener: (any Callback<String, Void>)?
  private var onToggleExpandListener: (any Callback<(String, Bool), Void>)?
  private var onReorderListener: (any Callback<SourceListReorderEvent, Void>)?
  private var onContextMenuActionListener: (any Callback<SourceListContextMenuEvent, Void>)?
  private var activeContextMenuTarget: DesktopMenuTarget?

  private var isApplyingProgrammatically = false
  private var selectionGeneration: UInt64 = 0

  var items: [SourceListItem] = [] {
    didSet {
      rebuildTree()
    }
  }

  var selectedId: String? = nil {
    didSet {
      selectionGeneration &+= 1
      applySelection()
    }
  }

  var expandedIds: [String] = [] {
    didSet {
      applyExpandedState()
    }
  }

  var reorderable: Bool = false {
    didSet {
      if reorderable {
        outlineView.registerForDraggedTypes([sourceListPasteboardType])
      } else {
        outlineView.unregisterDraggedTypes()
      }
    }
  }

  var contextMenuItems: [FlatMenuItem] = []

  var disabled: Bool = false {
    didSet {
      outlineView.isEnabled = !disabled
    }
  }

  var controlSize: ControlSize = .regular {
    didSet {
      guard controlSize != oldValue else { return }
      reloadRows()
      layoutNode.markDirty()
    }
  }

  var tintColor: Double? = nil {
    didSet {
      reloadRows()
    }
  }

  var tooltip: String? = nil {
    didSet {
      outlineView.toolTip = tooltip
    }
  }

  var accessibilityLabel: String? = nil {
    didSet {
      outlineView.setAccessibilityLabel(accessibilityLabel)
    }
  }

  override init() throws {
    let scroll = NSScrollView()
    scroll.drawsBackground = false
    scroll.borderType = .noBorder
    scroll.hasVerticalScroller = true
    scroll.hasHorizontalScroller = false
    scroll.autohidesScrollers = true

    let outline = NitroSourceListOutlineView()
    let column = NSTableColumn(identifier: NSUserInterfaceItemIdentifier("SourceListColumn"))
    column.isEditable = false
    column.resizingMask = .autoresizingMask
    outline.addTableColumn(column)
    outline.outlineTableColumn = column
    outline.headerView = nil
    outline.style = .sourceList
    outline.floatsGroupRows = false
    outline.allowsMultipleSelection = false
    outline.allowsEmptySelection = false
    outline.allowsTypeSelect = true
    outline.backgroundColor = .clear
    outline.rowSizeStyle = .default
    outline.intercellSpacing = NSSize(width: 0, height: 2)

    scroll.documentView = outline

    self.scrollView = scroll
    self.outlineView = outline
    self.view = DesktopControlHostView(control: scroll)
    self.layoutNode = DesktopControlHelpers.makeMeasuredLayoutNode {
      let rowCount = max(1, outline.numberOfRows)
      return CGSize(width: 220, height: CGFloat(rowCount) * 30.0)
    }
    try super.init()

    delegateProxy.owner = self
    outline.dataSource = delegateProxy
    outline.delegate = delegateProxy
    outline.contextMenuProvider = { [weak self] row in
      self?.buildContextMenu(forRow: row)
    }
  }

  deinit {
    dispose()
  }

  func setOnSelect(listener: (any Callback<String, Void>)?) throws {
    onSelectListener = listener
  }

  func setOnToggleExpand(listener: (any Callback<(String, Bool), Void>)?) throws {
    onToggleExpandListener = listener
  }

  func setOnReorder(listener: (any Callback<SourceListReorderEvent, Void>)?) throws {
    onReorderListener = listener
  }

  func setOnContextMenuAction(listener: (any Callback<SourceListContextMenuEvent, Void>)?) throws {
    onContextMenuActionListener = listener
  }

  func dispose() {
    onSelectListener = nil
    onToggleExpandListener = nil
    onReorderListener = nil
    onContextMenuActionListener = nil
    activeContextMenuTarget = nil
    delegateProxy.owner = nil
    rootNodes.removeAll()
    nodesById.removeAll()
    DesktopControlHelpers.onMainThread { [view, scrollView, outlineView, delegateProxy] in
      withExtendedLifetime((view, delegateProxy)) {
        outlineView.contextMenuProvider = nil
        outlineView.unregisterDraggedTypes()
        outlineView.dataSource = nil
        outlineView.delegate = nil
        outlineView.reloadData()
        outlineView.removeFromSuperview()
        scrollView.documentView = nil
      }
    }
  }

  // MARK: - Tree & Rendering

  private func rebuildTree() {
    isApplyingProgrammatically = true
    defer { isApplyingProgrammatically = false }

    var map: [String: SourceListNode] = [:]
    var ordered: [SourceListNode] = []
    for item in items {
      let node = SourceListNode(item: item)
      map[item.id] = node
      ordered.append(node)
    }

    var roots: [SourceListNode] = []
    for node in ordered {
      if let parentId = node.item.parentId, let parent = map[parentId], parent !== node {
        parent.children.append(node)
      } else {
        roots.append(node)
      }
    }

    // Groups the user opened or closed keep that state; `expandedIds` applies to new groups.
    let previousExpansion = currentExpansion()
    rootNodes = roots
    nodesById = map
    outlineView.reloadData()
    applyExpandedStateInternal(keeping: previousExpansion)
    applySelectionInternal()
    layoutNode.markDirty()
  }

  /// Redraws every row without changing which groups are open.
  private func reloadRows() {
    isApplyingProgrammatically = true
    defer { isApplyingProgrammatically = false }
    let expansion = currentExpansion()
    outlineView.reloadData()
    applyExpandedStateInternal(keeping: expansion)
    applySelectionInternal()
  }

  private func currentExpansion() -> [String: Bool] {
    var expansion: [String: Bool] = [:]
    for (id, node) in nodesById where !node.children.isEmpty {
      expansion[id] = outlineView.isItemExpanded(node)
    }
    return expansion
  }

  private func applyExpandedState() {
    isApplyingProgrammatically = true
    defer { isApplyingProgrammatically = false }
    applyExpandedStateInternal()
  }

  /// Expands sections and the groups in `expandedIds`, except groups listed in `kept`, which
  /// keep the expansion they had.
  private func applyExpandedStateInternal(keeping kept: [String: Bool] = [:]) {
    let expandedSet = Set(expandedIds)
    for node in rootNodes {
      applyExpandRecursive(node, expandedSet: expandedSet, kept: kept)
    }
  }

  private func applyExpandRecursive(_ node: SourceListNode, expandedSet: Set<String>, kept: [String: Bool]) {
    guard !node.children.isEmpty else { return }
    let shouldExpand = node.item.isSection == true || (kept[node.item.id] ?? expandedSet.contains(node.item.id))
    if shouldExpand {
      outlineView.expandItem(node)
    } else {
      outlineView.collapseItem(node)
    }
    for child in node.children {
      applyExpandRecursive(child, expandedSet: expandedSet, kept: kept)
    }
  }

  private func applySelection() {
    isApplyingProgrammatically = true
    defer { isApplyingProgrammatically = false }
    applySelectionInternal()
  }

  private func applySelectionInternal() {
    DesktopControlHelpers.applyWithoutAnimation {
      guard let selectedId = self.selectedId, let node = self.nodesById[selectedId] else {
        self.outlineView.deselectAll(nil)
        return
      }
      let row = self.outlineView.row(forItem: node)
      if row >= 0 {
        self.outlineView.selectRowIndexes(IndexSet(integer: row), byExtendingSelection: false)
      }
    }
  }

  fileprivate func makeCellView(for node: SourceListNode, in outlineView: NSOutlineView) -> NSView {
    let item = node.item
    let isSection = item.isSection == true
    let cellId = NSUserInterfaceItemIdentifier(isSection ? "HeaderCell" : "DataCell")
    let cell: NSTableCellView
    if let reused = outlineView.makeView(withIdentifier: cellId, owner: nil) as? NSTableCellView {
      cell = reused
    } else {
      cell = makeFreshCellView(identifier: cellId, isSection: isSection)
    }

    cell.toolTip = item.tooltip

    if let textField = cell.textField {
      textField.stringValue = item.label
      if isSection {
        textField.font = NSFont.systemFont(ofSize: 11, weight: .semibold)
        textField.textColor = .secondaryLabelColor
      } else {
        textField.font = DesktopControlHelpers.systemFont(for: controlSize)
        textField.textColor = (item.disabled == true || disabled) ? .disabledControlTextColor : .labelColor
      }
    }

    if !isSection {
      if let imageView = cell.imageView {
        if let sym = DesktopControlHelpers.sfSymbol(item.symbolName, description: item.label) {
          imageView.image = sym
          imageView.contentTintColor = DesktopControlHelpers.nsColor(from: tintColor) ?? .controlAccentColor
          imageView.isHidden = false
        } else {
          imageView.image = nil
          imageView.isHidden = true
        }
      }
      if let badgeField = cell.viewWithTag(7701) as? NSTextField {
        if let badge = item.badge, !badge.isEmpty {
          badgeField.stringValue = badge
          badgeField.isHidden = false
        } else {
          badgeField.stringValue = ""
          badgeField.isHidden = true
        }
      }
    }
    return cell
  }

  private func makeFreshCellView(identifier: NSUserInterfaceItemIdentifier, isSection: Bool) -> NSTableCellView {
    let cell = NSTableCellView()
    cell.identifier = identifier

    let textField = NSTextField(labelWithString: "")
    textField.translatesAutoresizingMaskIntoConstraints = false
    textField.lineBreakMode = .byTruncatingTail
    textField.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    cell.textField = textField
    cell.addSubview(textField)

    if isSection {
      NSLayoutConstraint.activate([
        textField.leadingAnchor.constraint(equalTo: cell.leadingAnchor, constant: 4),
        textField.trailingAnchor.constraint(equalTo: cell.trailingAnchor, constant: -4),
        textField.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
      ])
      return cell
    }

    let imageView = NSImageView()
    imageView.translatesAutoresizingMaskIntoConstraints = false
    imageView.imageScaling = .scaleProportionallyDown
    imageView.setContentHuggingPriority(.required, for: .horizontal)
    cell.imageView = imageView
    cell.addSubview(imageView)

    let badge = NSTextField(labelWithString: "")
    badge.tag = 7701
    badge.translatesAutoresizingMaskIntoConstraints = false
    badge.font = NSFont.monospacedDigitSystemFont(ofSize: 11, weight: .medium)
    badge.textColor = .secondaryLabelColor
    badge.alignment = .right
    badge.setContentHuggingPriority(.required, for: .horizontal)
    badge.setContentCompressionResistancePriority(.required, for: .horizontal)
    cell.addSubview(badge)

    NSLayoutConstraint.activate([
      imageView.leadingAnchor.constraint(equalTo: cell.leadingAnchor, constant: 4),
      imageView.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
      imageView.widthAnchor.constraint(equalToConstant: 16),
      imageView.heightAnchor.constraint(equalToConstant: 16),

      textField.leadingAnchor.constraint(equalTo: imageView.trailingAnchor, constant: 6),
      textField.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
      textField.trailingAnchor.constraint(lessThanOrEqualTo: badge.leadingAnchor, constant: -6),

      badge.trailingAnchor.constraint(equalTo: cell.trailingAnchor, constant: -6),
      badge.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
    ])
    return cell
  }

  // MARK: - Event Handling

  fileprivate func handleOutlineSelectionDidChange() {
    guard !isApplyingProgrammatically else { return }
    let row = outlineView.selectedRow
    guard row >= 0, let node = outlineView.item(atRow: row) as? SourceListNode else {
      applySelection()
      return
    }
    let chosenId = node.item.id
    if chosenId == selectedId { return }
    let expectedGeneration = selectionGeneration
    if let listener = onSelectListener {
      do {
        try listener.callSync(chosenId)
      } catch {
        DesktopErrorHandler.report(error)
      }
    }
    if selectionGeneration == expectedGeneration {
      applySelection()
    }
  }

  fileprivate func handleToggleExpand(id: String, expanded: Bool) {
    guard !isApplyingProgrammatically else { return }
    if let listener = onToggleExpandListener {
      do {
        try listener.callSync(id, expanded)
      } catch {
        DesktopErrorHandler.report(error)
      }
    }
  }

  fileprivate func handleReorder(itemId: String, newParentId: String?, newIndex: Int) {
    if let listener = onReorderListener {
      do {
        try listener.callSync(
          SourceListReorderEvent(itemId: itemId, newParentId: newParentId, newIndex: Double(newIndex))
        )
      } catch {
        DesktopErrorHandler.report(error)
      }
    }
  }

  private func buildContextMenu(forRow row: Int) -> NSMenu? {
    guard !contextMenuItems.isEmpty,
          let node = outlineView.item(atRow: row) as? SourceListNode,
          node.item.isSection != true else {
      return nil
    }
    let itemId = node.item.id
    do {
      let built = try DesktopMenuBuilder.buildMenu(title: node.item.label, items: contextMenuItems) { [weak self] menuItemId in
        guard let self, let listener = self.onContextMenuActionListener else { return }
        do {
          try listener.callSync(SourceListContextMenuEvent(itemId: itemId, menuItemId: menuItemId))
        } catch {
          DesktopErrorHandler.report(error)
        }
      }
      activeContextMenuTarget = built.target
      return built.menu
    } catch {
      DesktopErrorHandler.report(error)
      return nil
    }
  }
}
