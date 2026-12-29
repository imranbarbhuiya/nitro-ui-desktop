internal import AppKit
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer

private final class ToolbarSearchDelegateProxy: NSObject, NSSearchFieldDelegate {
  var onTextChange: ((NSSearchField) -> Void)?
  var onEndEditing: (() -> Void)?
  var onSubmit: ((String) -> Void)?
  let textState = ControlledTextState()

  func controlTextDidChange(_ obj: Notification) {
    if let field = obj.object as? NSSearchField {
      onTextChange?(field)
    }
  }

  func controlTextDidEndEditing(_ obj: Notification) {
    onEndEditing?()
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

/// The window chrome a toolbar changes, saved on attach and restored on detach.
private struct WindowChrome {
  let title: String
  let subtitle: String
  let toolbarStyle: NSWindow.ToolbarStyle
  let separatorStyle: NSTitlebarSeparatorStyle

  init(of window: NSWindow) {
    title = window.title
    subtitle = window.subtitle
    toolbarStyle = window.toolbarStyle
    separatorStyle = window.titlebarSeparatorStyle
  }

  func restore(on window: NSWindow) {
    window.title = title
    window.subtitle = subtitle
    window.toolbarStyle = toolbarStyle
    window.titlebarSeparatorStyle = separatorStyle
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
  private var savedChrome: WindowChrome?

  private var actionProxies: [String: ControlActionProxy] = [:]
  /// The proxies behind each menu item's entries, keyed by toolbar item id.
  private var menuProxies: [String: [ControlActionProxy]] = [:]
  private var searchDelegates: [String: ToolbarSearchDelegateProxy] = [:]
  private var segmentedControls: [String: NSSegmentedControl] = [:]
  private var searchItems: [String: NSSearchToolbarItem] = [:]
  private var buttonItems: [String: NSToolbarItem] = [:]
  private var toggleButtons: [String: NSButton] = [:]
  private var menuItemsById: [String: NSMenuToolbarItem] = [:]
  /// The config each menu item's menu was last built from, so unchanged menus are not rebuilt.
  private var menuConfigs: [String: ToolbarItemConfig] = [:]
  private let controlled = ControlledValue()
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
    didSet { applyWindowChrome() }
  }

  var items: [ToolbarItemConfig] = [] {
    didSet {
      controlled.valueDidChange()
      syncItems(previous: oldValue)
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
    toolbarDelegate.owner = nil
    // The caches hold AppKit items and the proxies their targets point at; they are detached and
    // released in the main-thread block, never on the thread running `deinit`.
    let caches = takeItemCaches()
    let window = attachedWindow
    let detachedToolbar = toolbar
    let chrome = savedChrome
    toolbar = nil
    attachedWindow = nil
    savedChrome = nil
    DesktopControlHelpers.onMainThread { [view, toolbarDelegate] in
      withExtendedLifetime(toolbarDelegate) {
        Self.detach(caches)
        view.onMovedToWindow = nil
        if let window, window.toolbar === detachedToolbar {
          window.toolbar = nil
          chrome?.restore(on: window)
          NotificationCenter.default.post(name: .nitroAppToolbarDidLeaveWindow, object: window)
        }
        detachedToolbar?.delegate = nil
      }
    }
  }

  /// Per-item objects taken out of the caches, to detach on the main thread.
  private struct ItemCaches {
    let proxies: [ControlActionProxy]
    let searchDelegates: [ToolbarSearchDelegateProxy]
    let searchItems: [NSSearchToolbarItem]
    let otherItems: [AnyObject]
  }

  private func takeItemCaches() -> ItemCaches {
    let caches = ItemCaches(
      proxies: Array(actionProxies.values) + menuProxies.values.flatMap { $0 },
      searchDelegates: Array(searchDelegates.values),
      searchItems: Array(searchItems.values),
      otherItems: Array(segmentedControls.values) + Array(buttonItems.values) + Array(toggleButtons.values)
        + Array(menuItemsById.values)
    )
    actionProxies.removeAll()
    menuProxies.removeAll()
    searchDelegates.removeAll()
    segmentedControls.removeAll()
    searchItems.removeAll()
    buttonItems.removeAll()
    toggleButtons.removeAll()
    menuItemsById.removeAll()
    menuConfigs.removeAll()
    return caches
  }

  private static func detach(_ caches: ItemCaches) {
    for proxy in caches.proxies {
      proxy.onAction = nil
    }
    for searchItem in caches.searchItems {
      searchItem.searchField.delegate = nil
    }
    for del in caches.searchDelegates {
      del.onTextChange = nil
      del.onEndEditing = nil
      del.onSubmit = nil
    }
    withExtendedLifetime(caches.otherItems) {}
  }

  /// Drops every per-item object. Main thread only; `dispose()` defers the same work there.
  private func clearItemCaches() {
    Self.detach(takeItemCaches())
  }

  private func handleWindowChanged(_ window: NSWindow?) {
    if attachedWindow === window { return }
    if let previous = attachedWindow, previous.toolbar === toolbar {
      previous.toolbar = nil
      savedChrome?.restore(on: previous)
      NotificationCenter.default.post(name: .nitroAppToolbarDidLeaveWindow, object: previous)
    }
    attachedWindow = window
    savedChrome = window.map(WindowChrome.init(of:))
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
    window.titlebarSeparatorStyle = showsBaselineSeparator ? .automatic : .none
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
    case .sidebartrackingseparator:
      return .sidebarTrackingSeparator
    case .flexiblespace:
      return .flexibleSpace
    case .space:
      return .space
    case .button, .toggle, .segmented, .search, .menu, .sidebartoggle:
      // The system `.toggleSidebar` item is created by AppKit without asking the delegate, so it
      // could not report `onSidebarToggle`; this item sends the same action and then reports it.
      return NSToolbarItem.Identifier("NitroToolbarItem.\(config.id)")
    }
  }

  private func syncItems(previous: [ToolbarItemConfig]) {
    guard let toolbar else { return }
    // Before a change of structure replaces the fields and their state.
    for config in items {
      if let value = config.searchValue, value != previous.first(where: { $0.id == config.id })?.searchValue {
        searchDelegates[config.id]?.textState.answerEdit(with: value)
      }
    }
    let nextSig = structureSignature()
    if nextSig != lastStructureSignature {
      lastStructureSignature = nextSig
      clearItemCaches()
      while !toolbar.items.isEmpty {
        toolbar.removeItem(at: 0)
      }
      // Append rather than insert at the config index: an item the delegate cannot create (a
      // tracking separator without a split view) is skipped, and later indexes would overrun.
      for id in resolvedItemIdentifiers() {
        toolbar.insertItem(withItemIdentifier: id, at: toolbar.items.count)
      }
      return
    }

    // Update live item properties in place without recreating toolbar items (preserves search focus!).
    isApplyingProgrammatically = true
    defer { isApplyingProgrammatically = false }

    for config in items {
      if let item = toolbar.items.first(where: { $0.itemIdentifier == identifier(for: config) }) {
        Self.applyCommonProperties(to: item, config: config)
      }
      switch config.kind {
      case .button:
        if let item = buttonItems[config.id] {
          item.title = config.label ?? ""
          item.image = DesktopControlHelpers.sfSymbol(config.symbolName, description: config.label ?? config.id)
          item.isEnabled = !(config.disabled ?? false)
          item.isBordered = config.bordered ?? true
          Self.applyProminence(to: item, config: config)
        }
      case .toggle:
        if let btn = toggleButtons[config.id] {
          Self.applyTitleAndImage(to: btn, config: config)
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
          // Without `searchValue` the field is uncontrolled and keeps what the user typed. A
          // controlled value is written only when it changed, so unrelated item updates never
          // touch the text being typed.
          if let textState = searchDelegates[config.id]?.textState {
            let previousValue = previous.first { $0.id == config.id }?.searchValue
            if let desired = config.searchValue {
              if desired != previousValue {
                textState.valueDidChange(desired, in: searchItem.searchField) {
                  DesktopControlHelpers.applyWithoutAnimation {
                    searchItem.searchField.stringValue = desired
                  }
                }
              }
            } else {
              textState.reset()
            }
          }
        }
      case .menu:
        if let menuItem = menuItemsById[config.id], menuConfigs[config.id] != config {
          updateMenuItem(menuItem, with: config)
          Self.applyProminence(to: menuItem, config: config)
        }
      case .sidebartoggle, .sidebartrackingseparator, .flexiblespace, .space:
        break
      }
    }
  }

  /// Label, palette label, tooltip and region shared by every item kind that has a config.
  private static func applyCommonProperties(to item: NSToolbarItem, config: ToolbarItemConfig) {
    switch config.kind {
    case .button, .toggle, .segmented, .menu:
      item.label = config.label ?? config.id
      item.paletteLabel = config.label ?? config.id
      item.toolTip = config.tooltip
      item.isNavigational = config.navigational ?? false
    case .search:
      item.label = config.label ?? "Search"
      item.paletteLabel = config.label ?? "Search"
      item.toolTip = config.tooltip ?? "Search"
    case .sidebartoggle:
      item.label = config.label ?? "Sidebar"
      item.paletteLabel = config.label ?? "Toggle Sidebar"
      item.toolTip = config.tooltip ?? "Toggle Sidebar"
      item.image = DesktopControlHelpers.sfSymbol(config.symbolName ?? "sidebar.leading", description: item.label)
      item.isNavigational = true
      item.isEnabled = !(config.disabled ?? false)
    case .sidebartrackingseparator, .flexiblespace, .space:
      break
    }
  }

  private static func applyTitleAndImage(to button: NSButton, config: ToolbarItemConfig) {
    let title = config.label ?? ""
    let image = DesktopControlHelpers.sfSymbol(config.symbolName, description: config.label ?? config.id)
    button.title = title
    button.image = image
    if image == nil {
      button.imagePosition = .noImage
    } else {
      button.imagePosition = title.isEmpty ? .imageOnly : .imageLeading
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
      let item = NSToolbarItem(itemIdentifier: identifier)
      Self.applyCommonProperties(to: item, config: config)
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
      Self.applyProminence(to: item, config: config)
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
      let btn = NSButton()
      Self.applyTitleAndImage(to: btn, config: config)
      btn.bezelStyle = .toolbar
      btn.setButtonType(.pushOnPushOff)
      btn.state = (config.active == true) ? .on : .off
      btn.isEnabled = !(config.disabled ?? false)
      btn.toolTip = config.tooltip
      let itemId = config.id
      let proxy = ControlActionProxy()
      proxy.onAction = { [weak self] _ in
        guard let self else { return }
        self.controlled.propose(restore: {
          guard let currentCfg = self.items.first(where: { $0.id == itemId }) else { return }
          DesktopControlHelpers.applyWithoutAnimation {
            btn.state = (currentCfg.active == true) ? .on : .off
          }
        }) {
          try self.onItemPressListener?.callSync(itemId)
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
        self.controlled.propose(restore: { self.updateSegmentedControl(seg, with: latestCfg) }) {
          try self.onSegmentSelectListener?.callSync(itemId, Double(idx), segId)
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
      del.onTextChange = { [weak self, weak searchItem, weak del] field in
        guard let self, let searchItem, let del, !self.isApplyingProgrammatically,
              let text = del.textState.textDidChange(in: field, write: {
                self.restoreSearchValue(of: searchItem, itemId: itemId)
              }) else {
          return
        }
        let send = {
          // While the user types, a rejected edit stays until editing ends (see `ControlledTextState`).
          let isEditing = field.currentEditor() != nil
          self.controlled.propose(restore: {
            if !isEditing {
              self.restoreSearchValue(of: searchItem, itemId: itemId)
            }
          }) {
            try self.onSearchChangeListener?.callSync(itemId, text)
          }
        }
        if self.items.first(where: { $0.id == itemId })?.searchValue == nil {
          send()
        } else {
          del.textState.sendEdit(text, send)
        }
      }
      del.onEndEditing = { [weak self, weak searchItem, weak del] in
        guard let self, let searchItem, let del else { return }
        del.textState.reset()
        self.restoreSearchValue(of: searchItem, itemId: itemId)
      }
      del.onSubmit = { [weak self, weak del] text in
        // React can clear the listener while the submit waits.
        guard let self, let del, let listener = self.onSearchSubmitListener else { return }
        del.textState.submit(text) { text in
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
      Self.applyCommonProperties(to: menuItem, config: config)
      menuItem.showsIndicator = true
      updateMenuItem(menuItem, with: config)
      Self.applyProminence(to: menuItem, config: config)
      menuItemsById[config.id] = menuItem
      return menuItem

    case .sidebartrackingseparator, .flexiblespace, .space:
      return nil
    }
  }

  private static func applyProminence(to item: NSToolbarItem, config: ToolbarItemConfig) {
    if #available(macOS 26.0, *) {
      item.style = config.prominent == true ? .prominent : .plain
    }
  }

  /// Shows the controlled `searchValue`; uncontrolled items keep their text.
  private func restoreSearchValue(of searchItem: NSSearchToolbarItem, itemId: String) {
    guard let controlled = items.first(where: { $0.id == itemId })?.searchValue,
          searchItem.searchField.stringValue != controlled else {
      return
    }
    isApplyingProgrammatically = true
    defer { isApplyingProgrammatically = false }
    DesktopControlHelpers.applyWithoutAnimation {
      searchItem.searchField.stringValue = controlled
    }
  }

  private func updateSegmentedControl(_ seg: NSSegmentedControl, with config: ToolbarItemConfig) {
    DesktopControlHelpers.applySegments(config.segments ?? [], to: seg)
    seg.isEnabled = !(config.disabled ?? false)
    DesktopControlHelpers.applyWithoutAnimation {
      DesktopControlHelpers.selectSegment(at: config.selectedSegmentIndex, in: seg)
    }
  }

  private func updateMenuItem(_ item: NSMenuToolbarItem, with config: ToolbarItemConfig) {
    menuConfigs[config.id] = config
    item.title = config.label ?? ""
    item.image = DesktopControlHelpers.sfSymbol(config.symbolName, description: config.label ?? config.id)
    item.isEnabled = !(config.disabled ?? false)
    let menu = NSMenu(title: config.label ?? "")
    menu.autoenablesItems = false
    let toolbarItemId = config.id
    var proxies: [ControlActionProxy] = []
    for opt in config.menuItems ?? [] {
      if opt.isSeparator == true {
        menu.addItem(.separator())
        continue
      }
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
      proxies.append(proxy)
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
    // Replaces the previous entries' proxies; their ids may have changed.
    menuProxies[toolbarItemId] = proxies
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
