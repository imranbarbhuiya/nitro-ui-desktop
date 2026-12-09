internal import AppKit
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer
internal import QuartzCore

private func makePointerEvent(
  from event: NSEvent,
  in view: NSView,
  button: PointerButton
) -> DesktopPointerEvent {
  let local = view.convert(event.locationInWindow, from: nil)
  let windowHeight = view.window?.contentView?.bounds.height ?? 0
  let windowX = Double(event.locationInWindow.x)
  let windowY = windowHeight > 0 ? Double(windowHeight - event.locationInWindow.y) : Double(event.locationInWindow.y)
  let flags = event.modifierFlags
  return DesktopPointerEvent(
    x: Double(local.x),
    y: Double(local.y),
    windowX: windowX,
    windowY: windowY,
    button: button,
    clickCount: Double(event.clickCount),
    shift: flags.contains(.shift),
    control: flags.contains(.control),
    alt: flags.contains(.option),
    meta: flags.contains(.command)
  )
}

private func makeKeyEvent(from event: NSEvent) -> DesktopKeyEvent {
  let flags = event.modifierFlags
  let key = event.charactersIgnoringModifiers ?? event.characters ?? ""
  return DesktopKeyEvent(
    key: key,
    code: Double(event.keyCode),
    isRepeat: event.isARepeat,
    shift: flags.contains(.shift),
    control: flags.contains(.control),
    alt: flags.contains(.option),
    meta: flags.contains(.command)
  )
}

private final class DesktopSecondaryClickRecognizer: NSGestureRecognizer {
  var onClick: ((NSEvent) -> Void)?

  /// Whether a Control-click is a secondary click, as it is across macOS. Set while `onSecondaryClick` is, so a
  /// view without it still gets Control-clicks as left clicks.
  var recognizesControlClick = false

  override func rightMouseDown(with event: NSEvent) {
    recognize(event)
  }

  override func mouseDown(with event: NSEvent) {
    guard recognizesControlClick, event.modifierFlags.contains(.control) else {
      state = .failed
      return
    }
    recognize(event)
  }

  private func recognize(_ event: NSEvent) {
    guard isEnabled, let view else {
      state = .failed
      return
    }
    let local = view.convert(event.locationInWindow, from: nil)
    guard view.bounds.contains(local) else {
      state = .failed
      return
    }
    state = .ended
    onClick?(event)
  }
}

private final class DesktopMiddleClickRecognizer: NSGestureRecognizer {
  var onClick: ((NSEvent) -> Void)?

  override func otherMouseDown(with event: NSEvent) {
    guard isEnabled, event.buttonNumber == 2, let view else {
      state = .failed
      return
    }
    let local = view.convert(event.locationInWindow, from: nil)
    guard view.bounds.contains(local) else {
      state = .failed
      return
    }
    state = .ended
    onClick?(event)
  }
}

final class DesktopInteractionView: NSView, NSDraggingSource {
  weak var owner: HybridDesktopViewAttachment?
  private var trackingAreaRef: NSTrackingArea?
  private var focusRingLayer: CAShapeLayer?
  private var dragMouseDownPoint: NSPoint?
  private var dragStartedForCurrentDown = false
  private var isCurrentlyFocused = false

  override var isFlipped: Bool { true }

  override var acceptsFirstResponder: Bool {
    return owner?.focusable ?? false
  }

  override func acceptsFirstMouse(for event: NSEvent?) -> Bool {
    return true
  }

  override func updateTrackingAreas() {
    super.updateTrackingAreas()
    if let existing = trackingAreaRef {
      removeTrackingArea(existing)
    }
    let area = NSTrackingArea(
      rect: bounds,
      options: [.mouseEnteredAndExited, .mouseMoved, .activeAlways, .inVisibleRect],
      owner: self,
      userInfo: nil
    )
    addTrackingArea(area)
    trackingAreaRef = area
  }

  override func layout() {
    super.layout()
    updateFocusRingPath()
  }

  override func resetCursorRects() {
    super.resetCursorRects()
    guard let style = owner?.cursor, style != .default else { return }
    addCursorRect(bounds, cursor: Self.nsCursor(for: style))
  }

  // MARK: - Hover & Pointer Move

  override func mouseEntered(with event: NSEvent) {
    let pt = convert(event.locationInWindow, from: nil)
    owner?.emitHoverChange(hovered: true, x: Double(pt.x), y: Double(pt.y))
  }

  override func mouseExited(with event: NSEvent) {
    let pt = convert(event.locationInWindow, from: nil)
    owner?.emitHoverChange(hovered: false, x: Double(pt.x), y: Double(pt.y))
  }

  override func mouseMoved(with event: NSEvent) {
    let pt = convert(event.locationInWindow, from: nil)
    owner?.emitPointerMove(x: Double(pt.x), y: Double(pt.y))
  }

  // MARK: - Focus & Keyboard

  override func becomeFirstResponder() -> Bool {
    guard owner?.focusable == true else { return false }
    // The window focuses a clicked view before `mouseDown`; a Control-click is a secondary click, not a focus click.
    // `focus()` still works while one is handled, such as from `onSecondaryClick`.
    if owner?.isFocusingProgrammatically == false, let event = NSApp.currentEvent, event.type == .leftMouseDown,
       event.window === window, owner?.treatsAsSecondaryClick(event) == true {
      return false
    }
    isCurrentlyFocused = true
    updateFocusRingVisibility()
    owner?.emitFocusChange(true)
    return true
  }

  override func resignFirstResponder() -> Bool {
    isCurrentlyFocused = false
    updateFocusRingVisibility()
    owner?.emitFocusChange(false)
    return true
  }

  override func keyDown(with event: NSEvent) {
    let handled = owner?.emitKeyDown(makeKeyEvent(from: event)) ?? false
    if !handled {
      super.keyDown(with: event)
    }
  }

  override func keyUp(with event: NSEvent) {
    owner?.emitKeyUp(makeKeyEvent(from: event))
    super.keyUp(with: event)
  }

  // MARK: - Mouse Down & Drag Out

  override func mouseDown(with event: NSEvent) {
    // The secondary-click recognizer reports a Control-click; it doesn't also focus the view or start a drag.
    if owner?.treatsAsSecondaryClick(event) == true {
      return
    }
    if owner?.focusable == true {
      _ = window?.makeFirstResponder(self)
    }
    dragMouseDownPoint = event.locationInWindow
    dragStartedForCurrentDown = false
    super.mouseDown(with: event)
  }

  override func mouseDragged(with event: NSEvent) {
    if let payload = owner?.dragSourcePayload,
       !dragStartedForCurrentDown,
       let start = dragMouseDownPoint {
      let dist = hypot(event.locationInWindow.x - start.x, event.locationInWindow.y - start.y)
      if dist >= 4 {
        let items = buildDraggingItems(for: payload)
        if !items.isEmpty {
          dragStartedForCurrentDown = true
          owner?.emitDragStart()
          _ = beginDraggingSession(with: items, event: event, source: self)
          return
        }
      }
    }
    super.mouseDragged(with: event)
  }

  override func mouseUp(with event: NSEvent) {
    dragMouseDownPoint = nil
    dragStartedForCurrentDown = false
    super.mouseUp(with: event)
  }

  // MARK: - NSDraggingSource (Drag Out)

  func draggingSession(
    _ session: NSDraggingSession,
    sourceOperationMaskFor context: NSDraggingContext
  ) -> NSDragOperation {
    return .copy
  }

  func draggingSession(
    _ session: NSDraggingSession,
    endedAt screenPoint: NSPoint,
    operation: NSDragOperation
  ) {
    owner?.emitDragEnd(succeeded: !operation.isEmpty)
  }

  func buildDraggingItems(for payload: DragDropPayload) -> [NSDraggingItem] {
    var items: [NSDraggingItem] = []
    let previewSize = NSSize(width: max(32, min(bounds.width, 180)), height: max(24, min(bounds.height, 44)))
    let previewImage = NSImage(size: previewSize, flipped: false) { rect in
      NSColor.controlAccentColor.withAlphaComponent(0.22).setFill()
      NSBezierPath(roundedRect: rect.insetBy(dx: 1, dy: 1), xRadius: 6, yRadius: 6).fill()
      NSColor.controlAccentColor.setStroke()
      NSBezierPath(roundedRect: rect.insetBy(dx: 1, dy: 1), xRadius: 6, yRadius: 6).stroke()
      return true
    }

    for path in payload.files where !path.isEmpty {
      let fileURL = URL(fileURLWithPath: path) as NSURL
      let item = NSDraggingItem(pasteboardWriter: fileURL)
      item.setDraggingFrame(NSRect(origin: .zero, size: previewSize), contents: previewImage)
      items.append(item)
    }

    if let text = payload.text, !text.isEmpty {
      let item = NSDraggingItem(pasteboardWriter: text as NSString)
      item.setDraggingFrame(NSRect(origin: .zero, size: previewSize), contents: previewImage)
      items.append(item)
    }

    return items
  }

  // MARK: - NSDraggingDestination (Drag In)

  override func draggingEntered(_ sender: any NSDraggingInfo) -> NSDragOperation {
    guard owner?.acceptsDrop == true else { return [] }
    let pb = sender.draggingPasteboard
    let hasFiles = pb.canReadObject(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true])
    let hasText = pb.string(forType: .string) != nil
    guard hasFiles || hasText else { return [] }
    owner?.emitDragHoverChange(true)
    return .copy
  }

  override func draggingExited(_ sender: (any NSDraggingInfo)?) {
    owner?.emitDragHoverChange(false)
  }

  override func performDragOperation(_ sender: any NSDraggingInfo) -> Bool {
    guard owner?.acceptsDrop == true else { return false }
    let pb = sender.draggingPasteboard
    let fileURLs = (pb.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL]) ?? []
    let files = fileURLs.map(\.path)
    let text = pb.string(forType: .string)
    guard !files.isEmpty || text != nil else { return false }

    let localPoint = convert(sender.draggingLocation, from: nil)
    owner?.emitDragHoverChange(false)
    owner?.emitDrop(DropEvent(x: Double(localPoint.x), y: Double(localPoint.y), text: text, files: files))
    return true
  }

  // MARK: - Focus Ring Rendering

  func updateFocusRingVisibility() {
    let shouldShow = isCurrentlyFocused && (owner?.showsFocusRing ?? true)
    if !shouldShow {
      focusRingLayer?.removeFromSuperlayer()
      focusRingLayer = nil
      return
    }
    guard let hostView = superview else { return }
    if !hostView.wantsLayer { hostView.wantsLayer = true }
    guard let hostLayer = hostView.layer else { return }

    let ring: CAShapeLayer
    if let existing = focusRingLayer {
      ring = existing
    } else {
      ring = CAShapeLayer()
      ring.fillColor = nil
      ring.lineWidth = 3.0
      ring.zPosition = 100
      hostLayer.addSublayer(ring)
      focusRingLayer = ring
    }
    ring.strokeColor = NSColor.controlAccentColor.withAlphaComponent(0.9).cgColor
    updateFocusRingPath()
  }

  private func updateFocusRingPath() {
    guard let ring = focusRingLayer, let hostView = superview else { return }
    let inset: CGFloat = 1.5
    let radius = max(0, (hostView.layer?.cornerRadius ?? 0) - inset)
    let rect = hostView.bounds.insetBy(dx: inset, dy: inset)
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    ring.frame = hostView.bounds
    ring.path = CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil)
    CATransaction.commit()
  }

  func cleanup() {
    focusRingLayer?.removeFromSuperlayer()
    focusRingLayer = nil
    if let area = trackingAreaRef {
      removeTrackingArea(area)
      trackingAreaRef = nil
    }
    unregisterDraggedTypes()
    owner = nil
  }

  private static func nsCursor(for style: CursorStyle) -> NSCursor {
    switch style {
    case .default: return .arrow
    case .pointer: return .pointingHand
    case .text: return .iBeam
    case .crosshair: return .crosshair
    case .grab: return .openHand
    case .grabbing: return .closedHand
    case .notallowed: return .operationNotAllowed
    case .resizeleftright: return .resizeLeftRight
    case .resizeupdown: return .resizeUpDown
    case .copy: return .dragCopy
    }
  }
}

final class HybridDesktopViewAttachment: HybridNativeDesktopViewAttachmentSpec {
  private weak var targetView: NSView?
  private var interactionView: DesktopInteractionView?
  private var secondaryClickRecognizer: DesktopSecondaryClickRecognizer?
  private var middleClickRecognizer: DesktopMiddleClickRecognizer?
  private var isDetached = false

  private var onHoverChange: (any Callback<(Bool, Double, Double), Void>)?
  private var onPointerMove: (any Callback<(Double, Double), Void>)?
  private var onSecondaryClick: (any Callback<DesktopPointerEvent, Void>)?
  private var onMiddleClick: (any Callback<DesktopPointerEvent, Void>)?
  private var onFocusChange: (any Callback<Bool, Void>)?
  private var onKeyDown: (any Callback<DesktopKeyEvent, Bool>)?
  private var onKeyUp: (any Callback<DesktopKeyEvent, Void>)?
  private var onDragHoverChange: (any Callback<Bool, Void>)?
  private var onDrop: (any Callback<DropEvent, Void>)?
  private var onDragStart: (any Callback<(), Void>)?
  private var onDragEnd: (any Callback<Bool, Void>)?

  var dragSourcePayload: DragDropPayload?

  var cursor: CursorStyle = .default {
    didSet {
      guard let interactionView else { return }
      interactionView.window?.invalidateCursorRects(for: interactionView)
    }
  }

  var tooltip: String? {
    get { targetView?.toolTip }
    set {
      targetView?.toolTip = newValue
      interactionView?.toolTip = newValue
    }
  }

  var focusable: Bool = false {
    didSet {
      if !focusable && isFocused {
        _ = try? blur()
      }
    }
  }

  var showsFocusRing: Bool = true {
    didSet {
      interactionView?.updateFocusRingVisibility()
    }
  }

  var isFocused: Bool {
    guard let interactionView, let window = interactionView.window else { return false }
    return window.firstResponder === interactionView
  }

  var acceptsDrop: Bool = false {
    didSet {
      guard let interactionView else { return }
      if acceptsDrop {
        interactionView.registerForDraggedTypes([.fileURL, .string])
      } else {
        interactionView.unregisterDraggedTypes()
      }
    }
  }

  init(view: any HybridViewSpec) throws {
    let hostView = view.view
    self.targetView = hostView
    try super.init()

    let overlay = DesktopInteractionView(frame: hostView.bounds)
    overlay.autoresizingMask = [.width, .height]
    overlay.owner = self
    // Place below interactive children so child TapGestureRecognizers keep left-click priority,
    // while hover tracking, cursor rects, drop target, and focus remain active across the view.
    hostView.addSubview(overlay, positioned: .below, relativeTo: nil)
    self.interactionView = overlay

    let rightRec = DesktopSecondaryClickRecognizer()
    rightRec.onClick = { [weak self] event in
      guard let self, let target = self.targetView else { return }
      self.emitSecondaryClick(makePointerEvent(from: event, in: target, button: .right))
    }
    hostView.addGestureRecognizer(rightRec)
    self.secondaryClickRecognizer = rightRec

    let middleRec = DesktopMiddleClickRecognizer()
    middleRec.onClick = { [weak self] event in
      guard let self, let target = self.targetView else { return }
      self.emitMiddleClick(makePointerEvent(from: event, in: target, button: .middle))
    }
    hostView.addGestureRecognizer(middleRec)
    self.middleClickRecognizer = middleRec
  }

  deinit {
    detachInternal()
  }

  func focus() throws -> Bool {
    guard focusable, let interactionView, let window = interactionView.window else {
      return false
    }
    // A count, so a focus() from a focus listener, nested inside this one, doesn't end it early.
    programmaticFocusDepth += 1
    defer { programmaticFocusDepth -= 1 }
    return window.makeFirstResponder(interactionView)
  }

  func blur() throws -> Bool {
    guard let interactionView, let window = interactionView.window else {
      return false
    }
    if window.firstResponder === interactionView {
      return window.makeFirstResponder(nil)
    }
    return false
  }

  func setOnHoverChange(listener: (any Callback<(Bool, Double, Double), Void>)?) throws {
    onHoverChange = listener
  }

  func setOnPointerMove(listener: (any Callback<(Double, Double), Void>)?) throws {
    onPointerMove = listener
  }

  func setOnSecondaryClick(listener: (any Callback<DesktopPointerEvent, Void>)?) throws {
    onSecondaryClick = listener
    secondaryClickRecognizer?.recognizesControlClick = listener != nil
  }

  func setOnMiddleClick(listener: (any Callback<DesktopPointerEvent, Void>)?) throws {
    onMiddleClick = listener
  }

  func setOnFocusChange(listener: (any Callback<Bool, Void>)?) throws {
    onFocusChange = listener
  }

  func setOnKeyDown(listener: (any Callback<DesktopKeyEvent, Bool>)?) throws {
    onKeyDown = listener
  }

  func setOnKeyUp(listener: (any Callback<DesktopKeyEvent, Void>)?) throws {
    onKeyUp = listener
  }

  func setOnDragHoverChange(listener: (any Callback<Bool, Void>)?) throws {
    onDragHoverChange = listener
  }

  func setOnDrop(listener: (any Callback<DropEvent, Void>)?) throws {
    onDrop = listener
  }

  func setDragSource(payload: DragDropPayload?) throws {
    dragSourcePayload = payload
  }

  func setOnDragStart(listener: (any Callback<(), Void>)?) throws {
    onDragStart = listener
  }

  func setOnDragEnd(listener: (any Callback<Bool, Void>)?) throws {
    onDragEnd = listener
  }

  func detach() throws {
    detachInternal()
  }

  // MARK: - Emitters

  fileprivate func emitHoverChange(hovered: Bool, x: Double, y: Double) {
    guard let onHoverChange else { return }
    do { try onHoverChange.callSync((hovered, x, y)) } catch { DesktopErrorHandler.report(error) }
  }

  fileprivate func emitPointerMove(x: Double, y: Double) {
    guard let onPointerMove else { return }
    do { try onPointerMove.callSync((x, y)) } catch { DesktopErrorHandler.report(error) }
  }

  /// How many `focus()` calls are asking the window for focus, so a Control-click being handled doesn't refuse them.
  private var programmaticFocusDepth = 0

  fileprivate var isFocusingProgrammatically: Bool {
    return programmaticFocusDepth > 0
  }

  fileprivate func treatsAsSecondaryClick(_ event: NSEvent) -> Bool {
    return onSecondaryClick != nil && event.modifierFlags.contains(.control)
  }

  fileprivate func emitSecondaryClick(_ event: DesktopPointerEvent) {
    guard let onSecondaryClick else { return }
    do { try onSecondaryClick.callSync(event) } catch { DesktopErrorHandler.report(error) }
  }

  fileprivate func emitMiddleClick(_ event: DesktopPointerEvent) {
    guard let onMiddleClick else { return }
    do { try onMiddleClick.callSync(event) } catch { DesktopErrorHandler.report(error) }
  }

  fileprivate func emitFocusChange(_ focused: Bool) {
    guard let onFocusChange else { return }
    do { try onFocusChange.callSync(focused) } catch { DesktopErrorHandler.report(error) }
  }

  fileprivate func emitKeyDown(_ event: DesktopKeyEvent) -> Bool {
    guard let onKeyDown else { return false }
    do {
      return try onKeyDown.callSync(event)
    } catch {
      DesktopErrorHandler.report(error)
      return false
    }
  }

  fileprivate func emitKeyUp(_ event: DesktopKeyEvent) {
    guard let onKeyUp else { return }
    do { try onKeyUp.callSync(event) } catch { DesktopErrorHandler.report(error) }
  }

  fileprivate func emitDragHoverChange(_ draggingOver: Bool) {
    guard let onDragHoverChange else { return }
    do { try onDragHoverChange.callSync(draggingOver) } catch { DesktopErrorHandler.report(error) }
  }

  fileprivate func emitDrop(_ event: DropEvent) {
    guard let onDrop else { return }
    do { try onDrop.callSync(event) } catch { DesktopErrorHandler.report(error) }
  }

  fileprivate func emitDragStart() {
    guard let onDragStart else { return }
    do { try onDragStart.callSync() } catch { DesktopErrorHandler.report(error) }
  }

  fileprivate func emitDragEnd(succeeded: Bool) {
    guard let onDragEnd else { return }
    do { try onDragEnd.callSync(succeeded) } catch { DesktopErrorHandler.report(error) }
  }

  private func detachInternal() {
    guard !isDetached else { return }
    isDetached = true

    onHoverChange = nil
    onPointerMove = nil
    onSecondaryClick = nil
    onMiddleClick = nil
    onFocusChange = nil
    onKeyDown = nil
    onKeyUp = nil
    onDragHoverChange = nil
    onDrop = nil
    onDragStart = nil
    onDragEnd = nil
    dragSourcePayload = nil

    let target = targetView
    let rightRec = secondaryClickRecognizer
    let middleRec = middleClickRecognizer
    let overlay = interactionView
    secondaryClickRecognizer = nil
    middleClickRecognizer = nil
    interactionView = nil
    targetView = nil
    DesktopControlHelpers.onMainThread {
      if let rightRec {
        rightRec.onClick = nil
        target?.removeGestureRecognizer(rightRec)
      }
      if let middleRec {
        middleRec.onClick = nil
        target?.removeGestureRecognizer(middleRec)
      }
      if let overlay {
        if overlay.window?.firstResponder === overlay {
          _ = overlay.window?.makeFirstResponder(nil)
        }
        overlay.cleanup()
        overlay.removeFromSuperview()
      }
      target?.toolTip = nil
    }
  }
}
