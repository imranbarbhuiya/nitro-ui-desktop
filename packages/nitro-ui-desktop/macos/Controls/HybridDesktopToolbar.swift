internal import AppKit
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer

private final class ToolbarSearchDelegateProxy: NSObject, NSSearchFieldDelegate {
  var onTextChange: ((String) -> Void)?
  var onSubmit: ((String) -> Void)?

  func controlTextDidChange(_ obj: Notification) {
    if let field = obj.object as? NSSearchField {
      onTextChange?(field.stringValue)
    }
  }

  func control(_ control: NSControl, textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
    if commandSelector == #selector(NSResponder.insertNewline(_:)),
       let field = control as? NSSearchField {
      onSubmit?(field.stringValue)
      return true
    }
    return false
  }
}

private final class DesktopToolbarDelegateProxy: NSObject, NSToolbarDelegate {
  weak var owner: HybridDesktopToolbar?

  func toolbarAllowedItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
    return owner?.resolvedItemIdentifiers() ?? []
  }

  func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
    return owner?.resolvedItemIdentifiers() ?? []
  }

  func toolbar(
    _ toolbar: NSToolbar,
    itemForItemIdentifier itemIdentifier: NSToolbarItem.Identifier,
    willBeInsertedIntoToolbar flag: Bool
  ) -> NSToolbarItem? {
    return owner?.makeToolbarItem(for: itemIdentifier)
  }
}

final class HybridDesktopToolbar: HybridNativeDesktopToolbarSpec {
  typealias AllowedChildrenType = Never

  let view: DesktopControlHostView<NSView>
  let layoutNode: LayoutNode
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private let toolbarId = NSToolbar.Identifier("NitroDesktopToolbar.\(UUID().uuidString)")
  private let toolbarDelegate = DesktopToolbarDelegateProxy()
  private var toolbar: NSToolbar?
  private weak var attachedWindow: NSWindow?

  private var actionProxies: [String: ControlActionProxy] = [:]
  private var searchDelegates: [String: ToolbarSearchDelegateProxy] = [:]
  private var segmentedControls: [String: NSSegmentedControl] = [:]
  private var searchItems: [String: NSSearchToolbarItem] = [:]
  private var buttonItems: [String: NSToolbarItem] = [:]
  private var toggleButtons: [String: NSButton] = [:]
  private var menuItemsById: [String: NSMenuToolbarItem] = [:]
  private var stateGeneration: UInt64 = 0
  private var isApplyingProgrammatically = false
  private var lastStructureSignature: String = ""

  private var onItemPressListener: (any Callback<String, Void>)?
  private var onSegmentSelectListener: (any Callback<(String, Double, String), Void>)?
  private var onSearchChangeListener: (any Callback<(String, String), Void>)?
  private var onSearchSubmitListener: (any Callback<(String, String), Void>)?
  private var onMenuSelectListener: (any Callback<(String, String), Void>)?
  private var onSidebarToggleListener: (any Callback<(), Void>)?

  var title: String? = nil {
    didSet { applyWindowChrome() }
  }

  var subtitle: String? = nil {
    didSet { applyWindowChrome() }
  }

  var toolbarStyle: ToolbarStyle = .unified {
    didSet { applyWindowChrome() }
  }

  var displayMode: ToolbarDisplayMode = .icononly {
    didSet { applyDisplayMode() }
  }

  var showsBaselineSeparator: Bool = true {
    didSet { toolbar?.showsBaselineSeparator = showsBaselineSeparator }
  }

  var items: [ToolbarItemConfig] = [] {
    didSet {
      stateGeneration &+= 1
      syncItems()
    }
  }

  override init() throws {
    let sentinel = NSView(frame: .zero)
    self.view = DesktopControlHostView(control: sentinel)
    self.layoutNode = DesktopControlHelpers.makeMeasuredLayoutNode { .zero }
    try super.init()

    toolbarDelegate.owner = self
    view.onMovedToWindow = { [weak self] window in
      self?.handleWindowChanged(window)
    }
  }

  deinit {
    dispose()
  }

  func setOnItemPress(listener: (any Callback<String, Void>)?) throws {
    onItemPressListener = listener
  }

  func setOnSegmentSelect(listener: (any Callback<(String, Double, String), Void>)?) throws {
    onSegmentSelectListener = listener
  }

  func setOnSearchChange(listener: (any Callback<(String, String), Void>)?) throws {
    onSearchChangeListener = listener
  }

  func setOnSearchSubmit(listener: (any Callback<(String, String), Void>)?) throws {
    onSearchSubmitListener = listener
  }

  func setOnMenuSelect(listener: (any Callback<(String, String), Void>)?) throws {
    onMenuSelectListener = listener
  }

  func setOnSidebarToggle(listener: (any Callback<(), Void>)?) throws {
    onSidebarToggleListener = listener
  }

  func dispose() {
    onItemPressListener = nil
    onSegmentSelectListener = nil
    onSearchChangeListener = nil
    onSearchSubmitListener = nil
    onMenuSelectListener = nil
    onSidebarToggleListener = nil
    view.onMovedToWindow = nil
    if let window = attachedWindow, window.toolbar === toolbar {
      window.toolbar = nil
    }
    toolbar?.delegate = nil
    toolbar = nil
    attachedWindow = nil
    toolbarDelegate.owner = nil
    clearItemCaches()
  }

  private func clearItemCaches() {
    for proxy in actionProxies.values {
      proxy.onAction = nil
    }
    actionProxies.removeAll()
    for del in searchDelegates.values {
      del.onTextChange = nil
      del.onSubmit = nil
    }
    searchDelegates.removeAll()
    segmentedControls.removeAll()
    searchItems.removeAll()
    buttonItems.removeAll()
    toggleButtons.removeAll()
    menuItemsById.removeAll()
  }

  private func handleWindowChanged(_ window: NSWindow?) {
    if attachedWindow === window { return }
    if let previous = attachedWindow, previous.toolbar === toolbar {
      previous.toolbar = nil
    }
    attachedWindow = window
    guard let window else {
      toolbar?.delegate = nil
      toolbar = nil
      clearItemCaches()
      return
    }

    let tb = NSToolbar(identifier: toolbarId)
    tb.delegate = toolbarDelegate
    tb.allowsUserCustomization = false
    tb.autosavesConfiguration = false
    tb.showsBaselineSeparator = showsBaselineSeparator
    toolbar = tb
    lastStructureSignature = structureSignature()
    applyDisplayMode()
    window.toolbar = tb
    applyWindowChrome()
  }

  private func applyWindowChrome() {
    guard let window = attachedWindow else { return }
    if let title {
      window.title = title
    }
    window.subtitle = subtitle ?? ""
    window.titleVisibility = .visible
    window.titlebarAppearsTransparent = false
    switch toolbarStyle {
    case .unified:
      window.toolbarStyle = .unified
    case .unifiedcompact:
      window.toolbarStyle = .unifiedCompact
    case .expanded:
      window.toolbarStyle = .expanded
    case .preference:
      window.toolbarStyle = .preference
    }
  }

  private func applyDisplayMode() {
    guard let toolbar else { return }
    switch displayMode {
    case .icononly:
      toolbar.displayMode = .iconOnly
    case .iconandlabel:
      toolbar.displayMode = .iconAndLabel
    case .labelonly:
      toolbar.displayMode = .labelOnly
    }
  }

  private func structureSignature() -> String {
    items.map { "\($0.id):\($0.kind.stringValue)" }.joined(separator: "|")
  }

  fileprivate func resolvedItemIdentifiers() -> [NSToolbarItem.Identifier] {
    return items.map { identifier(for: $0) }
  }

  private func identifier(for config: ToolbarItemConfig) -> NSToolbarItem.Identifier {
    switch config.kind {
    case .sidebartoggle:
      return .toggleSidebar
    case .sidebartrackingseparator:
      return .sidebarTrackingSeparator
    case .flexiblespace:
      return .flexibleSpace
    case .space:
      return .space
    case .button, .toggle, .segmented, .search, .menu:
      return NSToolbarItem.Identifier("NitroToolbarItem.\(config.id)")
    }
  }

  private func syncItems() {
    guard let toolbar else { return }
    let nextSig = structureSignature()
    if nextSig != lastStructureSignature {
      lastStructureSignature = nextSig
      clearItemCaches()
      while !toolbar.items.isEmpty {
        toolbar.removeItem(at: 0)
      }
      let ids = resolvedItemIdentifiers()
      for (index, id) in ids.enumerated() {
        toolbar.insertItem(withItemIdentifier: id, at: index)
      }
      return
    }

    // Update live item properties in place without recreating toolbar items (preserves search focus!).
    isApplyingProgrammatically = true
    defer { isApplyingProgrammatically = false }

    for config in items {
      switch config.kind {
      case .button:
        if let item = buttonItems[config.id] {
          item.label = config.label ?? config.id
          item.title = config.label ?? ""
          item.image = DesktopControlHelpers.sfSymbol(config.symbolName, description: config.label ?? config.id)
          item.isEnabled = !(config.disabled ?? false)
          item.toolTip = config.tooltip
        }
      case .toggle:
        if let btn = toggleButtons[config.id] {
          btn.title = config.label ?? ""
          btn.image = DesktopControlHelpers.sfSymbol(config.symbolName, description: config.label ?? config.id)
          btn.isEnabled = !(config.disabled ?? false)
          btn.state = (config.active == true) ? .on : .off
          btn.toolTip = config.tooltip
        }
      case .segmented:
        if let seg = segmentedControls[config.id] {
          updateSegmentedControl(seg, with: config)
        }
      case .search:
        if let searchItem = searchItems[config.id] {
          searchItem.searchField.placeholderString = config.placeholder ?? "Search"
          searchItem.isEnabled = !(config.disabled ?? false)
          // Without `searchValue` the field is uncontrolled and keeps what the user typed.
          if let desired = config.searchValue, searchItem.searchField.stringValue != desired {
            DesktopControlHelpers.applyWithoutAnimation {
              searchItem.searchField.stringValue = desired
            }
          }
        }
      case .menu:
        if let menuItem = menuItemsById[config.id] {
          updateMenuItem(menuItem, with: config)
        }
      case .sidebartoggle, .sidebartrackingseparator, .flexiblespace, .space:
        break
      }
    }
  }

  fileprivate func makeToolbarItem(for identifier: NSToolbarItem.Identifier) -> NSToolbarItem? {
    if identifier == .sidebarTrackingSeparator {
      if let window = attachedWindow,
         let contentView = window.contentView,
         let splitView = Self.findSplitView(in: contentView) {
        return NSTrackingSeparatorToolbarItem(
          identifier: .sidebarTrackingSeparator,
          splitView: splitView,
          dividerIndex: 0
        )
      }
      return nil
    }

    guard let config = items.first(where: { self.identifier(for: $0) == identifier }) else {
      return nil
    }

    switch config.kind {
    case .sidebartoggle:
      let item = NSToolbarItem(itemIdentifier: .toggleSidebar)
      item.label = config.label ?? "Sidebar"
      item.paletteLabel = config.label ?? "Toggle Sidebar"
      item.toolTip = config.tooltip ?? "Toggle Sidebar"
      item.image = DesktopControlHelpers.sfSymbol(
        config.symbolName ?? "sidebar.leading",
        description: item.label
      )
      item.isNavigational = true
      let proxy = ControlActionProxy()
      proxy.onAction = { [weak self] sender in
        guard let self else { return }
        if let window = self.attachedWindow {
          _ = NSApp.sendAction(#selector(NSSplitViewController.toggleSidebar(_:)), to: nil, from: sender ?? window)
        }
        if let listener = self.onSidebarToggleListener {
          do {
            try listener.callSync()
          } catch {
            DesktopErrorHandler.report(error)
          }
        }
      }
      actionProxies[config.id] = proxy
      item.target = proxy
      item.action = #selector(ControlActionProxy.handleAction(_:))
      return item

    case .button:
      let item = NSToolbarItem(itemIdentifier: identifier)
      item.label = config.label ?? config.id
      item.paletteLabel = config.label ?? config.id
      item.title = config.label ?? ""
      item.toolTip = config.tooltip
      item.isNavigational = config.navigational ?? false
      item.isBordered = config.bordered ?? true
      item.image = DesktopControlHelpers.sfSymbol(config.symbolName, description: config.label ?? config.id)
      item.isEnabled = !(config.disabled ?? false)
      let itemId = config.id
      let proxy = ControlActionProxy()
      proxy.onAction = { [weak self] _ in
        guard let self, let listener = self.onItemPressListener else { return }
        do {
          try listener.callSync(itemId)
        } catch {
          DesktopErrorHandler.report(error)
        }
      }
      actionProxies[itemId] = proxy
      item.target = proxy
      item.action = #selector(ControlActionProxy.handleAction(_:))
      buttonItems[itemId] = item
      return item

    case .toggle:
      let item = NSToolbarItem(itemIdentifier: identifier)
      item.label = config.label ?? config.id
      item.paletteLabel = config.label ?? config.id
      item.toolTip = config.tooltip
      item.isNavigational = config.navigational ?? false
      let btn = NSButton(title: config.label ?? "", target: nil, action: nil)
      btn.bezelStyle = .toolbar
      btn.setButtonType(.pushOnPushOff)
      btn.state = (config.active == true) ? .on : .off
      let img = DesktopControlHelpers.sfSymbol(config.symbolName, description: config.label ?? config.id)
      btn.image = img
      if img != nil && (config.label ?? "").isEmpty {
        btn.imagePosition = .imageOnly
      } else if img != nil {
        btn.imagePosition = .imageLeading
      }
      btn.isEnabled = !(config.disabled ?? false)
      btn.toolTip = config.tooltip
      let itemId = config.id
      let proxy = ControlActionProxy()
      proxy.onAction = { [weak self] _ in
        guard let self else { return }
        let expectedGen = self.stateGeneration
        if let listener = self.onItemPressListener {
          do {
            try listener.callSync(itemId)
          } catch {
            DesktopErrorHandler.report(error)
          }
        }
        if self.stateGeneration == expectedGen,
           let currentCfg = self.items.first(where: { $0.id == itemId }) {
          DesktopControlHelpers.applyWithoutAnimation {
            btn.state = (currentCfg.active == true) ? .on : .off
          }
        }
      }
      actionProxies[itemId] = proxy
      btn.target = proxy
      btn.action = #selector(ControlActionProxy.handleAction(_:))
      toggleButtons[itemId] = btn
      item.view = btn
      return item

    case .segmented:
      let item = NSToolbarItem(itemIdentifier: identifier)
      item.label = config.label ?? config.id
      item.paletteLabel = config.label ?? config.id
      item.toolTip = config.tooltip
      item.isNavigational = config.navigational ?? false
      let seg = NSSegmentedControl()
      seg.trackingMode = .selectOne
      seg.segmentStyle = .automatic
      updateSegmentedControl(seg, with: config)
      let itemId = config.id
      let proxy = ControlActionProxy()
      proxy.onAction = { [weak self, weak seg] _ in
        guard let self, let seg else { return }
        let idx = seg.selectedSegment
        guard let latestCfg = self.items.first(where: { $0.id == itemId }),
              let segments = latestCfg.segments,
              idx >= 0, idx < segments.count else {
          return
        }
        let segId = segments[idx].id
        let expectedGen = self.stateGeneration
        if let listener = self.onSegmentSelectListener {
          do {
            try listener.callSync(itemId, Double(idx), segId)
          } catch {
            DesktopErrorHandler.report(error)
          }
        }
        if self.stateGeneration == expectedGen {
          self.updateSegmentedControl(seg, with: latestCfg)
        }
      }
      actionProxies[itemId] = proxy
      seg.target = proxy
      seg.action = #selector(ControlActionProxy.handleAction(_:))
      segmentedControls[itemId] = seg
      item.view = seg
      return item

    case .search:
      let searchItem = NSSearchToolbarItem(itemIdentifier: identifier)
      searchItem.label = config.label ?? "Search"
      searchItem.paletteLabel = config.label ?? "Search"
      searchItem.toolTip = config.tooltip ?? "Search"
      searchItem.resignsFirstResponderWithCancel = true
      searchItem.searchField.placeholderString = config.placeholder ?? "Search"
      searchItem.searchField.stringValue = config.searchValue ?? ""
      searchItem.searchField.sendsSearchStringImmediately = true
      searchItem.isEnabled = !(config.disabled ?? false)
      let itemId = config.id
      let del = ToolbarSearchDelegateProxy()
      del.onTextChange = { [weak self, weak searchItem] text in
        guard let self, !self.isApplyingProgrammatically else { return }
        let expectedGen = self.stateGeneration
        if let listener = self.onSearchChangeListener {
          do {
            try listener.callSync(itemId, text)
          } catch {
            DesktopErrorHandler.report(error)
          }
        }
        if self.stateGeneration == expectedGen,
           let controlled = self.items.first(where: { $0.id == itemId })?.searchValue {
          DesktopControlHelpers.applyWithoutAnimation {
            searchItem?.searchField.stringValue = controlled
          }
        }
      }
      del.onSubmit = { [weak self] text in
        guard let self else { return }
        if let listener = self.onSearchSubmitListener {
          do {
            try listener.callSync(itemId, text)
          } catch {
            DesktopErrorHandler.report(error)
          }
        }
      }
      searchDelegates[itemId] = del
      searchItem.searchField.delegate = del
      searchItems[itemId] = searchItem
      return searchItem

    case .menu:
      let menuItem = NSMenuToolbarItem(itemIdentifier: identifier)
      menuItem.label = config.label ?? config.id
      menuItem.paletteLabel = config.label ?? config.id
      menuItem.toolTip = config.tooltip
      menuItem.showsIndicator = true
      updateMenuItem(menuItem, with: config)
      menuItemsById[config.id] = menuItem
      return menuItem

    case .sidebartrackingseparator, .flexiblespace, .space:
      return nil
    }
  }

  private func updateSegmentedControl(_ seg: NSSegmentedControl, with config: ToolbarItemConfig) {
    let segs = config.segments ?? []
    seg.segmentCount = segs.count
    for (idx, s) in segs.enumerated() {
      seg.setLabel(s.label ?? "", forSegment: idx)
      if let img = DesktopControlHelpers.sfSymbol(s.symbolName, description: s.label ?? s.id) {
        seg.setImage(img, forSegment: idx)
      } else {
        seg.setImage(nil, forSegment: idx)
      }
      seg.setToolTip(s.tooltip, forSegment: idx)
      seg.setEnabled(!(s.disabled ?? false), forSegment: idx)
      if let w = s.width, w > 0 {
        seg.setWidth(CGFloat(w), forSegment: idx)
      } else {
        seg.setWidth(0, forSegment: idx)
      }
    }
    seg.isEnabled = !(config.disabled ?? false)
    let desired = Int(config.selectedSegmentIndex ?? -1)
    DesktopControlHelpers.applyWithoutAnimation {
      if desired >= 0 && desired < seg.segmentCount {
        seg.selectedSegment = desired
      } else {
        for i in 0 ..< seg.segmentCount {
          seg.setSelected(false, forSegment: i)
        }
      }
    }
  }

  private func updateMenuItem(_ item: NSMenuToolbarItem, with config: ToolbarItemConfig) {
    item.title = config.label ?? ""
    item.image = DesktopControlHelpers.sfSymbol(config.symbolName, description: config.label ?? config.id)
    item.isEnabled = !(config.disabled ?? false)
    let menu = NSMenu(title: config.label ?? "")
    menu.autoenablesItems = false
    let toolbarItemId = config.id
    for opt in config.menuItems ?? [] {
      if opt.isSeparator == true {
        menu.addItem(.separator())
        continue
      }
      let proxyKey = "\(toolbarItemId)::\(opt.id)"
      let proxy = ControlActionProxy()
      let optionId = opt.id
      proxy.onAction = { [weak self] _ in
        guard let self, let listener = self.onMenuSelectListener else { return }
        do {
          try listener.callSync(toolbarItemId, optionId)
        } catch {
          DesktopErrorHandler.report(error)
        }
      }
      actionProxies[proxyKey] = proxy
      let entry = NSMenuItem(
        title: opt.label,
        action: #selector(ControlActionProxy.handleAction(_:)),
        keyEquivalent: ""
      )
      entry.target = proxy
      entry.isEnabled = !(opt.disabled ?? false)
      entry.state = (opt.id == config.selectedMenuItemId) ? .on : .off
      if let img = DesktopControlHelpers.sfSymbol(opt.symbolName, description: opt.label) {
        entry.image = img
      }
      menu.addItem(entry)
    }
    item.menu = menu
  }

  private static func findSplitView(in root: NSView) -> NSSplitView? {
    if let split = root as? NSSplitView {
      return split
    }
    for sub in root.subviews {
      if let found = findSplitView(in: sub) {
        return found
      }
    }
    return nil
  }
}
