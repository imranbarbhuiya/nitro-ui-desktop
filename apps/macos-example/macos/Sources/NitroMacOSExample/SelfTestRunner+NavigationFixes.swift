import AppKit
import Foundation
import NitroUIApp
@_spi(Testing) import NitroUINavigation
@_spi(Testing) import NitroUIRenderer
#if DEBUG
  @_spi(Testing) import NitroUIDev
#endif

extension SelfTestRunner {
  func runNavigationFixChecks(window: NSWindow, contentView: NSView) async {
    #if DEBUG
      await runLauncherCloseCheck()
      await runServerURLCheck()
    #endif
    runMainMenuCheck()
    runOpenURLBufferCheck()
    await runSplitToolbarChecks(window: window, contentView: contentView)
    await runStackFixtureChecks(window: window, contentView: contentView)
    await runStackSheetFixtureChecks(window: window, contentView: contentView)
    await runReopenedWindowRejoinsSceneCheck()
    // Replaces the main window, so it runs last.
    await countingClosedReports { await runReloadKeepsWindowCheck() }
  }

  // MARK: - Dev launcher close

  #if DEBUG
    private func runLauncherCloseCheck() async {
      var userCloses = 0
      let closable = NitroDevUIPreview.showLauncher(onClose: { userCloses += 1 })
      closable?.performClose(nil)
      await sleepMs(40)
      let closedByUser = closable?.isVisible == false && userCloses == 1

      let dismissed = NitroDevUIPreview.showLauncher(onClose: { userCloses += 1 })
      NitroDevUIPreview.hideLauncher()
      await sleepMs(40)
      let hiddenQuietly = dismissed?.isVisible == false && userCloses == 1

      record(
        "navFix.devLauncherClose",
        passed: closable != nil && closedByUser && hiddenQuietly,
        detail: "shown=\(closable != nil) closedByUser=\(closedByUser) hiddenQuietly=\(hiddenQuietly) closes=\(userCloses)"
      )
    }
  #endif

  // MARK: - App delegate

  private func runMainMenuCheck() {
    var actions = Set<String>()
    func collect(_ menu: NSMenu) {
      for item in menu.items {
        if let action = item.action { actions.insert(NSStringFromSelector(action)) }
        if let submenu = item.submenu { collect(submenu) }
      }
    }
    if let mainMenu = NSApp.mainMenu { collect(mainMenu) }
    let expected = [
      "orderFrontStandardAboutPanel:", "hide:", "hideOtherApplications:", "unhideAllApplications:",
      "performZoom:", "arrangeInFront:", "toggleFullScreen:", "terminate:",
    ]
    let missing = expected.filter { !actions.contains($0) }
    record(
      "navFix.defaultMainMenu",
      passed: missing.isEmpty && NSApp.servicesMenu != nil,
      detail: "missing=\(missing) services=\(NSApp.servicesMenu != nil)"
    )
  }

  private func runOpenURLBufferCheck() {
    let installed = delegate.openURLsHandler
    let url = URL(string: "nitro-navfix://cold-launch")!
    delegate.openURLsHandler = nil
    delegate.application(NSApp, open: [url])
    var received: [URL] = []
    delegate.openURLsHandler = { received.append(contentsOf: $0) }
    let deliveredWhenSet = received == [url]
    delegate.application(NSApp, open: [url])
    let deliveredDirectly = received == [url, url]
    delegate.openURLsHandler = installed
    record(
      "navFix.openURLsBeforeHandler",
      passed: deliveredWhenSet && deliveredDirectly,
      detail: "whenSet=\(deliveredWhenSet) direct=\(deliveredDirectly) received=\(received.count)"
    )
  }

  // MARK: - Split toolbar

  private func toolbarItemIDs(_ window: NSWindow) -> [String] {
    window.toolbar?.items.map(\.itemIdentifier.rawValue) ?? []
  }

  private func runSplitToolbarChecks(window: NSWindow, contentView: NSView) async {
    window.setContentSize(NSSize(width: 900, height: 600))
    guard await clickTab("Tab:Split", in: window, contentView: contentView) else { return }
    _ = evalJS("globalThis.__nitroSplitBridge.setMounted(true); 'ok'")
    await sleepMs(300)

    // The gallery split hides the sidebar toggle, but its detail column still needs a Back button.
    let toolbarInstalled = window.toolbar?.identifier.hasPrefix("NitroNavigationSplitToolbar.") == true
    let noToggle = !toolbarItemIDs(window).contains(NSToolbarItem.Identifier.toggleSidebar.rawValue)
    _ = evalJS("globalThis.__nitroSplitBridge.pushSubDetail('NavFix'); 'ok'")
    await sleepMs(250)
    let backShown = toolbarItemIDs(window).contains("NitroNavigationSplitBack")
    sendKeyDown(in: window, characters: "[", keyCode: 33, modifiers: [.command])
    await sleepMs(250)
    let backHiddenAfterPop = !toolbarItemIDs(window).contains("NitroNavigationSplitBack")
    record(
      "navFix.splitBackWithoutSidebarToggle",
      passed: toolbarInstalled && noToggle && backShown && backHiddenAfterPop,
      detail: "toolbar=\(toolbarInstalled) noToggle=\(noToggle) back=\(backShown) hiddenAfterPop=\(backHiddenAfterPop) items=\(toolbarItemIDs(window))"
    )

    // A collapsed split has no sidebar, so toggling it must not reveal an empty one.
    _ = evalJS("globalThis.__nitroSplitBridge.setPrefersCollapsed(true); 'ok'")
    await sleepMs(250)
    let collapsed = NitroSplitDiagnostics.inspect(in: contentView).first
    _ = NitroSplitDiagnostics.toggleSidebar(at: 0, in: contentView)
    await sleepMs(250)
    let afterToggle = NitroSplitDiagnostics.inspect(in: contentView).first
    _ = evalJS("globalThis.__nitroSplitBridge.setPrefersCollapsed(false); 'ok'")
    await sleepMs(250)
    let expanded = NitroSplitDiagnostics.inspect(in: contentView).first
    record(
      "navFix.splitToggleIgnoredWhileCollapsed",
      passed: collapsed?.isCollapsed == true && afterToggle?.sidebarCollapsed == true
        && expanded?.isCollapsed == false && expanded?.sidebarCollapsed == false,
      detail: "collapsed=\(String(describing: collapsed?.isCollapsed)) sidebarAfterToggle=\(String(describing: afterToggle?.sidebarCollapsed)) expanded=\(String(describing: expanded?.sidebarCollapsed))"
    )

    _ = evalJS("globalThis.__nitroSplitBridge.setMounted(false); 'ok'")
    await sleepMs(200)
    record(
      "navFix.splitReleasesToolbar",
      passed: window.toolbar == nil,
      detail: "toolbar=\(String(describing: window.toolbar?.identifier))"
    )
    window.setContentSize(NSSize(width: 760, height: 560))
  }

  // MARK: - Stacks in tabs, sheets, keys

  private func navFixSnapshot() -> (routes: [String: [String]], presses: [String: Int]) {
    guard let json = evalJS("globalThis.__nitroNavigationFixesBridge.snapshot()"),
          let data = json.data(using: .utf8),
          let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
      return ([:], [:])
    }
    return (
      (object["routes"] as? [String: [String]]) ?? [:],
      (object["keyPresses"] as? [String: Int]) ?? [:]
    )
  }

  private func navFixImageRequests() -> Int {
    guard let json = evalJS("globalThis.__nitroNavigationFixesBridge.snapshot()"),
          let data = json.data(using: .utf8),
          let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
      return -1
    }
    return (object["imageRequests"] as? Int) ?? -1
  }

  /// An image on a tab that is hidden keeps its bitmap and does not load again when the tab returns, and one that
  /// React deletes while its tab is hidden lets the bitmap go. Leaves the second tab shown.
  private func runHiddenScreenImageChecks(window: NSWindow) async {
    func hasBitmap(_ view: NSView) -> Bool {
      collectLayers(view.layer).contains { $0.contents != nil }
    }
    await navFixRun("showSecondTab")
    let found = await waitFor { () -> NSView? in
      guard let root = window.contentView else { return nil }
      return self.allSubviews(in: root).first {
        String(describing: type(of: $0)) == "NitroImageView" && hasBitmap($0)
      }
    }
    guard let imageView = found else {
      record("navFix.hiddenScreenImage.found", passed: false, detail: "No image with a bitmap on the second tab")
      return
    }
    let requestsWhenShown = navFixImageRequests()

    await navFixRun("showThirdTab")
    let keptWhileHidden = imageView.window == nil && hasBitmap(imageView)
    await navFixRun("showSecondTab")
    let requestsAfterReturn = navFixImageRequests()
    record(
      "navFix.hiddenScreenImageKeepsBitmap",
      passed: keptWhileHidden && requestsWhenShown == 1 && requestsAfterReturn == 1 && hasBitmap(imageView),
      detail: "keptWhileHidden=\(keptWhileHidden) requests=\(requestsWhenShown)->\(requestsAfterReturn) shownAgain=\(hasBitmap(imageView))"
    )

    await navFixRun("showThirdTab")
    let bitmapBeforeDelete = hasBitmap(imageView)
    await navFixRun("secondRemoveImage")
    let released = await waitUntil { !hasBitmap(imageView) }
    record(
      "navFix.imageDeletedOnHiddenScreenReleasesBitmap",
      passed: bitmapBeforeDelete && released && imageView.window == nil,
      detail: "bitmapBeforeDelete=\(bitmapBeforeDelete) released=\(released)"
    )
    await navFixRun("showSecondTab")
  }

  /// The app's colors reach the segmented tab control, a click on another tab shows it, and a click on the tab that is
  /// already selected is reported too, which `NSTabView` itself doesn't do. Leaves the first tab shown.
  private func runTabBarChecks(contentView: NSView) async {
    let control = allSubviews(in: contentView).compactMap { $0 as? NSSegmentedControl }.first {
      $0.segmentCount == 3 && $0.label(forSegment: 0) == "NavFix First"
    }
    guard let control else {
      record("navFix.tabPresses", passed: false, detail: "Missing the tab control")
      return
    }
    func click(_ segment: Int) async -> [String] {
      control.selectedSegment = segment
      NSApp.sendAction(control.action!, to: control.target, from: control)
      await sleepMs(200)
      return evalJS("globalThis.__nitroNavigationFixesBridge.takeTabPresses()")?.split(separator: ",").map(String.init) ?? []
    }
    let again = await click(0)
    let other = await click(1)
    let secondShown = findTextView(in: contentView, prefix: "NavFix Second Home")?.isHiddenOrHasHiddenAncestor == false
    let back = await click(0)
    record(
      "navFix.tabPresses",
      passed: again == ["First"] && other == ["Second"] && secondShown && back == ["First"] && control.selectedSegment == 0,
      detail: "again=\(again) other=\(other) secondShown=\(secondShown) back=\(back) selected=\(control.selectedSegment)"
    )

    let before = control.selectedSegmentBezelColor
    await navFixRun("colorTabBar")
    let indicator = control.selectedSegmentBezelColor?.usingColorSpace(.sRGB)
    await navFixRun("resetTabBar")
    let restored = control.selectedSegmentBezelColor
    record(
      "navFix.tabBarActiveIndicatorColor",
      passed: before == nil && restored == nil && indicator.map { $0.redComponent > 0.99 && $0.greenComponent < 0.01 } == true,
      detail: "before=\(String(describing: before)) color=\(String(describing: indicator)) restored=\(String(describing: restored))"
    )
  }

  private func navFixRun(_ action: String) async {
    let result = evalJS("globalThis.__nitroNavigationFixesBridge.run('\(action)')") ?? "nil"
    if result != "ok" {
      record("navFix.action.\(action)", passed: false, detail: result)
    }
    await sleepMs(350)
  }

  private func sheetTexts(_ sheet: NSWindow?) -> [String] {
    guard let content = sheet?.contentView else { return [] }
    return allSubviews(in: content).compactMap { ($0 as? NSTextField)?.stringValue }
  }

  /// `NSTabViewController.view` is not flipped, unlike the views around it. A view inside a tab still reports the frame
  /// AppKit gives it, and takes clicks over its whole height.
  private func runTabContentGeometryCheck(window: NSWindow, contentView: NSView) async {
    guard let target = findTextView(in: contentView, prefix: "NavFix Tap Target")?.superview else {
      record("navFix.tabContentFrameInWindow", passed: false, detail: "Missing tap target on the first tab")
      return
    }
    let hasUnflippedAncestor = sequence(first: target, next: \.superview)
      .prefix { $0 !== contentView }
      .contains { !$0.isFlipped }
    let expected = target.convert(target.bounds, to: contentView)
    let reportedY = evalJS("String(globalThis.__nitroNavigationFixesBridge.tapTargetY())").flatMap(Double.init) ?? .nan
    record(
      "navFix.tabContentFrameInWindow",
      passed: hasUnflippedAncestor && abs(reportedY - expected.minY) < 0.5,
      detail: "y=\(reportedY) appKit=\(expected.minY) unflippedAncestor=\(hasUnflippedAncestor)"
    )

    for y in [target.bounds.minY + 4, target.bounds.maxY - 4] {
      sendClickAtWindowPoint(in: window, point: target.convert(NSPoint(x: target.bounds.midX, y: y), to: nil))
      await sleepMs(120)
    }
    let taps = evalJS("String(globalThis.__nitroNavigationFixesBridge.tapTargetTaps())") ?? "nil"
    record(
      "navFix.tabContentTapsNearEdges",
      passed: hasUnflippedAncestor && taps == "2",
      detail: "taps=\(taps) of 2, height=\(target.bounds.height) unflippedAncestor=\(hasUnflippedAncestor)"
    )

    await runTransformedInUnflippedParentCheck(target: target, window: window, contentView: contentView)
    await runTransformDirectionInUnflippedParentCheck(target: target, contentView: contentView)
    await runTransformedWindowRootCheck(target: target, window: window, contentView: contentView)
    await runTurnAcrossSuperviewsChecks(target: target, name: "TapTarget")
    if let scrollTarget = findTextView(in: contentView, prefix: "NavFix Scroll Target")?.enclosingScrollView {
      await runTurnAcrossSuperviewsChecks(target: scrollTarget, name: "ScrollTarget")
    } else {
      record("navFix.turnOfScrollTarget", passed: false, detail: "Missing scroll target on the first tab")
    }
    await runDrawnPivotChecks(window: window, contentView: contentView)
  }

  /// The fixture's magenta view in a picture of the window: its center in points, and its area.
  private struct DrawnTarget {
    var center: CGPoint
    var area: Double
    /// Of the box around it.
    var size: CGSize
  }

  /// Why the window server gave no picture of the window.
  private struct CaptureUnavailable: Error {
    let reason: String
  }

  /// Finds the magenta view in the pixels the window server draws for `window`, or returns nil when it isn't in them.
  /// `presentation()` isn't enough here: it can disagree with what is drawn, as it does for additive transform
  /// animations. Throws `CaptureUnavailable` when there is no picture to look at.
  private func findDrawnPivotTarget(in window: NSWindow) throws -> DrawnTarget? {
    // The SDK marks the function unavailable in favor of ScreenCaptureKit, which needs a permission even for the
    // process's own windows. This one doesn't for those.
    typealias CreateImage = @convention(c) (CGRect, UInt32, UInt32, UInt32) -> Unmanaged<CGImage>?
    guard let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "CGWindowListCreateImage") else {
      throw CaptureUnavailable(reason: "this macOS has no CGWindowListCreateImage")
    }
    let createImage = unsafeBitCast(symbol, to: CreateImage.self)
    let options: CGWindowImageOption = [.boundsIgnoreFraming, .bestResolution]
    guard let image = createImage(
      .null, CGWindowListOption.optionIncludingWindow.rawValue, UInt32(window.windowNumber), options.rawValue
    )?.takeRetainedValue(), let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) else {
      throw CaptureUnavailable(reason: "CGWindowListCreateImage returned no image")
    }
    let width = image.width
    let height = image.height
    var pixels = [UInt8](repeating: 0, count: width * height * 4)
    let isDrawn = pixels.withUnsafeMutableBytes { buffer -> Bool in
      guard let context = CGContext(
        data: buffer.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
        space: colorSpace, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
      ) else { return false }
      context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
      return true
    }
    guard isDrawn else { throw CaptureUnavailable(reason: "no bitmap for a \(width) by \(height) image") }
    var count = 0.0
    var sumX = 0.0
    var sumY = 0.0
    var minX = Double.infinity
    var maxX = -Double.infinity
    var minY = Double.infinity
    var maxY = -Double.infinity
    for y in 0 ..< height {
      for x in 0 ..< width {
        let index = (y * width + x) * 4
        guard pixels[index] > 200, pixels[index + 1] < 90, pixels[index + 2] > 200 else { continue }
        count += 1
        sumX += Double(x)
        sumY += Double(y)
        minX = min(minX, Double(x))
        maxX = max(maxX, Double(x))
        minY = min(minY, Double(y))
        maxY = max(maxY, Double(y))
      }
    }
    guard count > 0 else { return nil }
    let scale = Double(width) / window.frame.width
    return DrawnTarget(
      center: CGPoint(x: sumX / count / scale, y: sumY / count / scale), area: count / scale / scale,
      size: CGSize(width: (maxX - minX + 1) / scale, height: (maxY - minY + 1) / scale)
    )
  }

  /// While a view turns or scales, the pixels on screen keep its center in place, and stopping it leaves no translation
  /// behind. It does so under a flipped superview and under one that is not.
  private func runDrawnPivotChecks(window: NSWindow, contentView: NSView) async {
    func isMagenta(_ view: NSView) -> Bool {
      guard let color = view.layer?.backgroundColor.flatMap(NSColor.init(cgColor:))?.usingColorSpace(.sRGB) else {
        return false
      }
      return color.redComponent > 0.95 && color.greenComponent < 0.05 && color.blueComponent > 0.95
    }
    guard let target = allSubviews(in: contentView).first(where: isMagenta), let parent = target.superview,
          parent.isFlipped else {
      record("navFix.drawnPivot", passed: false, detail: "Missing pivot target on the first tab")
      return
    }
    let originalFrame = target.frame
    let wrapper = NSView(frame: parent.bounds)
    wrapper.wantsLayer = true
    parent.addSubview(wrapper)
    for isFlipped in [true, false] {
      if !isFlipped {
        let frameInWrapper = parent.convert(originalFrame, to: wrapper)
        wrapper.addSubview(target)
        target.frame = frameInWrapper
        await sleepMs(150)
      }
      await runTurnsLikeIOSChecks(of: target, isParentFlipped: isFlipped)
      do {
        try await runDrawnPivotChecks(of: target, in: window, isParentFlipped: isFlipped)
      } catch {
        let reason = (error as? CaptureUnavailable)?.reason ?? "\(error)"
        await navFixRun("stopPivotTarget")
        await navFixRun("resetPivotTarget")
        recordSkipped(
          "navFix.drawnPivotIn\(isFlipped ? "Flipped" : "Unflipped")Parent",
          reason: "no picture of the window",
          detail: "\(reason); \(DisplaySleepState.current().description)"
        )
      }
    }
    parent.addSubview(target)
    target.frame = originalFrame
    wrapper.removeFromSuperview()
    await sleepMs(150)
  }

  /// Turns, scales and springs go the way they do on iOS. The expected values are those of `UIViewPropertyAnimator` for
  /// the same changes, whose pixels were measured on iOS 27.2.
  private func runTurnsLikeIOSChecks(of target: NSView, isParentFlipped: Bool) async {
    guard let layer = target.layer else { return }
    let orientation: CGFloat = isParentFlipped ? 1 : -1
    let parentName = isParentFlipped ? "Flipped" : "Unflipped"
    /// The transform the running animation shows after a part of its duration, with the size the view has then.
    func transform(at progress: Double) async -> CATransform3D? {
      let animation = (layer.animationKeys() ?? []).first { $0.hasSuffix(".transform") }.flatMap(layer.animation(forKey:))
      guard let animation else { return nil }
      layer.speed = 0
      layer.timeOffset = animation.beginTime + animation.duration * progress
      CATransaction.flush()
      let transform = layer.presentation()?.transform
      layer.speed = 1
      layer.timeOffset = 0
      return transform
    }
    func degrees(_ transform: CATransform3D) -> CGFloat {
      atan2(transform.m12, transform.m11) * 180 / .pi * orientation
    }

    // Degrees after a quarter of the time, clockwise from where the turn starts.
    let expectedTurns: [(action: String, degrees: CGFloat)] = [
      ("halfTurnFrom0", 45), ("halfTurnFrom30", -45), ("halfTurnFrom45", 45), ("halfTurnFrom75", 45),
      ("halfTurnFrom90", 45), ("mirroredHalfTurnFrom0", 45), ("mirroredHalfTurnFrom30", -45),
    ]
    for (action, expected) in expectedTurns {
      await navFixRun("\(action)OfPivotTarget")
      // The model already has the end of the turn, half a turn from its start.
      let turned = await transform(at: 0.25).map { degrees($0) - degrees(layer.transform) + 180 } ?? .nan
      let shortest = turned - (turned / 360).rounded() * 360
      record(
        "navFix.\(action)AsOnIOSIn\(parentName)Parent",
        passed: abs(shortest - expected) < 0.5,
        detail: "degrees turned after a quarter=\(shortest), on iOS=\(expected)"
      )
      await navFixRun("stopPivotTarget")
      await navFixRun("resetPivotTarget")
    }

    // Changes in one block each run their own way, so their order shows. The scale is 1.4 by 0.6, the turn 90 degrees.
    let expectedOrders: [(action: String, matrix: [CGFloat])] = [
      ("turnThenScale", [1.320, 0.849, -0.566, 0.364]),
      ("scaleThenTurn", [1.320, 1.320, -0.364, 0.364]),
    ]
    for (action, expected) in expectedOrders {
      await navFixRun("\(action)OfPivotTarget")
      let shown = await transform(at: 0.5).map { [$0.m11, $0.m12 * orientation, $0.m21 * orientation, $0.m22] } ?? []
      record(
        "navFix.\(action)AsOnIOSIn\(parentName)Parent",
        passed: shown.count == 4 && zip(shown, expected).allSatisfy { abs($0 - $1) < 0.01 },
        detail: "matrix halfway=\(shown), on iOS=\(expected)"
      )
      await navFixRun("stopPivotTarget")
      await navFixRun("resetPivotTarget")
    }

    // The center stays on a straight line, unlike on iOS: while a view turns, shrinks and moves in one block, and while
    // one that was moved before only turns, which keeps it in place.
    for (action, expectedX) in [("turnShrinkAndMove", CGFloat(30)), ("halfTurnOfMovedView", 60)] {
      await navFixRun("\(action)OfPivotTarget")
      var farthest: CGFloat = 0
      var halfway = CGPoint(x: CGFloat.nan, y: .nan)
      for progress in [0.25, 0.5, 0.75] {
        let shown = await transform(at: progress)
        // While it turns, the layer is anchored at its center and the transform moves that from the corner's position.
        let x = (shown?.m41 ?? .nan) - target.bounds.width / 2
        let y = ((shown?.m42 ?? .nan) - target.bounds.height / 2) * orientation
        if progress == 0.5 {
          halfway = CGPoint(x: x, y: y)
        }
        farthest = y.isNaN ? .infinity : max(farthest, abs(y))
      }
      record(
        "navFix.\(action)OnStraightPathIn\(parentName)Parent",
        passed: abs(halfway.x - expectedX) < 0.1 && farthest < 0.1,
        detail: "center moved by \(halfway) halfway, expected (\(expectedX), 0); farthest off the line=\(farthest)"
      )
      await navFixRun("stopPivotTarget")
      await navFixRun("resetPivotTarget")
    }

    // Frequency times duration of the springs UIKit makes for these damping ratios, as measured on iOS.
    let expectedSprings: [(action: String, frequency: CGFloat)] = [
      ("spring02Move", 26.594), ("spring05Move", 12.717), ("spring08Move", 8.994), ("spring1Move", 9.233),
    ]
    for (action, expected) in expectedSprings {
      await navFixRun("\(action)OfPivotTarget")
      let spring = (layer.animationKeys() ?? []).compactMap { layer.animation(forKey: $0) as? CASpringAnimation }.first
      let frequency = spring.map { ($0.stiffness / $0.mass).squareRoot() * $0.duration } ?? .nan
      record(
        "navFix.\(action)AsOnIOSIn\(parentName)Parent",
        passed: abs(frequency - expected) < 0.01,
        detail: "frequency times duration=\(frequency), on iOS=\(expected)"
      )
      await navFixRun("stopPivotTarget")
      await navFixRun("resetPivotTarget")
    }
  }

  /// The checks of `runDrawnPivotChecks` under one superview.
  private func runDrawnPivotChecks(of target: NSView, in window: NSWindow, isParentFlipped: Bool) async throws {
    guard let start = try findDrawnPivotTarget(in: window), abs(start.area - 4400) < 200 else {
      let found = try findDrawnPivotTarget(in: window).map { "\($0)" } ?? "nothing"
      let sleepState = DisplaySleepState.current()
      if sleepState.isDisplayAsleepOrLocked {
        recordSkipped("navFix.drawnPivot", detail: "\(sleepState.description); found \(found)")
      } else {
        record("navFix.drawnPivot", passed: false, detail: "Expected a 100 by 44 view in the window, found \(found)")
      }
      return
    }
    func distance(_ drawn: DrawnTarget) -> CGFloat {
      hypot(drawn.center.x - start.center.x, drawn.center.y - start.center.y)
    }
    for action in ["timingTurn", "springTurn", "scale"] {
      await navFixRun("\(action)OfPivotTarget")
      var drift: CGFloat = 0
      var area = start.area
      for _ in 0 ..< 5 {
        await sleepMs(80)
        guard let drawn = try findDrawnPivotTarget(in: window) else {
          drift = .infinity
          break
        }
        drift = max(drift, distance(drawn))
        area = drawn.area
      }
      // How far the view got, so a check can't pass because nothing moved.
      let isMoving = !(target.layer?.animationKeys() ?? []).isEmpty
      await navFixRun("stopPivotTarget")
      let transform = target.layer?.transform ?? CATransform3DIdentity
      let degrees = abs(atan2(transform.m12, transform.m11) * 180 / .pi)
      let isPartWay = action == "scale" ? area < start.area * 0.9 && area > start.area * 0.17 : degrees > 5
      let stopped = try findDrawnPivotTarget(in: window).map(distance) ?? .infinity
      let json = evalJS("globalThis.__nitroNavigationFixesBridge.pivotTargetTranslation()") ?? "null"
      let translation = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Double]
      let translated = hypot(translation?["x"] ?? .nan, translation?["y"] ?? .nan)
      record(
        "navFix.\(action)DrawnAboutCenterIn\(isParentFlipped ? "Flipped" : "Unflipped")Parent",
        passed: isMoving && isPartWay && drift < 1 && stopped < 1 && translated < 0.1,
        detail: "drift=\(drift) stoppedOff=\(stopped) translation=\(translated) degrees=\(degrees) area=\(start.area)->\(area) moving=\(isMoving)"
      )
      await navFixRun("resetPivotTarget")
    }

    // A view that flips gets narrower at the pace it does on iOS and isn't skewed, also close to the moment it is flat.
    guard let layer = target.layer else { return }
    let flips: [(action: String, progress: Double, size: CGSize)] = [
      ("flipAcross", 0.4, CGSize(width: 20, height: 44)),
      ("flipDown", 0.4, CGSize(width: 100, height: 8.8)),
      ("springFlipAcross", 0.09, CGSize(width: 16.3, height: 44)),
      ("springFlipDown", 0.09, CGSize(width: 100, height: 7.2)),
    ]
    for (action, progress, expected) in flips {
      await navFixRun("\(action)OfPivotTarget")
      let animation = (layer.animationKeys() ?? []).first { $0.hasSuffix(".transform") }.flatMap(layer.animation(forKey:))
      layer.speed = 0
      layer.timeOffset = animation.map { $0.beginTime + $0.duration * progress } ?? 0
      CATransaction.flush()
      await sleepMs(150)
      let captured = Result { try findDrawnPivotTarget(in: window) }
      layer.speed = 1
      layer.timeOffset = 0
      await navFixRun("stopPivotTarget")
      await navFixRun("resetPivotTarget")
      let drawn = try captured.get()
      let size = drawn?.size ?? .zero
      // The box around a skewed view is larger than the view.
      let isFull = (drawn?.area ?? 0) > size.width * size.height * 0.9
      record(
        "navFix.\(action)AsOnIOSIn\(isParentFlipped ? "Flipped" : "Unflipped")Parent",
        passed: animation != nil && isFull && abs(size.width - expected.width) < 1.5
          && abs(size.height - expected.height) < 1.5,
        detail: "drawn \(size) with area \(drawn?.area ?? 0) after \(progress) of the time, on iOS \(expected)"
      )
    }
  }

  /// The window's root view is its `contentView`, and its parent, AppKit's frame view, is not flipped. With a transform
  /// on it, the views inside report the frame they are drawn at and take clicks there.
  private func runTransformedWindowRootCheck(target: NSView, window: NSWindow, contentView: NSView) async {
    guard window.contentView === contentView, let root = contentView as? any TransformableView,
          let frameView = contentView.superview, let frameLayer = frameView.layer, let layer = target.layer else {
      record("navFix.transformedWindowRootFrame", passed: false, detail: "The content view takes no transform, or has no layer")
      return
    }
    let original = root.nitroTransform
    let tapsBefore = evalJS("String(globalThis.__nitroNavigationFixesBridge.tapTargetTaps())").flatMap(Int.init) ?? 0
    // Down by more than the target's height, so a click that misses the transform misses the target.
    root.nitroTransform.translation = Point3D(x: 0, y: 60, z: 0)
    root.nitroTransform.rotationRadians = 0.02
    root.applyNitroTransform()
    await sleepMs(150)

    // The window's content coordinates start at the top left of the content view, and y grows down.
    let drawn = layer.convert(target.bounds, to: frameLayer)
    let content = contentView.frame
    let expected = CGRect(
      x: drawn.minX - content.minX, y: content.maxY - drawn.maxY, width: drawn.width, height: drawn.height
    )
    var reported = CGRect.null
    let json = evalJS("globalThis.__nitroNavigationFixesBridge.tapTargetFrame()") ?? "null"
    if let frame = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Double] {
      reported = CGRect(
        x: frame["x"] ?? .nan, y: frame["y"] ?? .nan, width: frame["width"] ?? .nan, height: frame["height"] ?? .nan
      )
    }
    for fraction in [0.25, 0.75] {
      let point = CGPoint(x: target.bounds.width * fraction, y: target.bounds.height * fraction)
      let drawnAt = layer.convert(point, to: frameLayer)
      sendClickAtWindowPoint(in: window, point: frameView.convert(drawnAt, to: nil))
      await sleepMs(120)
    }
    let tapsAfter = evalJS("String(globalThis.__nitroNavigationFixesBridge.tapTargetTaps())").flatMap(Int.init) ?? 0

    root.nitroTransform = original
    root.applyNitroTransform()
    await sleepMs(150)

    let movedDown = !frameView.isFlipped && contentView.isFlipped && expected.minY > 40
    record(
      "navFix.transformedWindowRootFrame",
      passed: movedDown && abs(reported.minX - expected.minX) < 0.5 && abs(reported.minY - expected.minY) < 0.5
        && abs(reported.width - expected.width) < 0.5 && abs(reported.height - expected.height) < 0.5,
      detail: "reported=\(reported) coreAnimation=\(expected)"
    )
    record(
      "navFix.transformedWindowRootTaps",
      passed: movedDown && tapsAfter - tapsBefore == 2,
      detail: "taps=\(tapsAfter - tapsBefore) of 2, drawn at \(expected)"
    )
  }

  /// A running transform animation goes on when the view leaves its superview and comes back, under a flipped superview
  /// and under one that is not. It ends when the view moves between the two.
  private func runTurnAcrossSuperviewsChecks(target: NSView, name: String) async {
    guard let parent = target.superview, parent.isFlipped, let layer = target.layer else {
      record("navFix.turnOf\(name)", passed: false, detail: "The view's parent is not flipped, or it has no layer")
      return
    }
    let originalFrame = target.frame
    let siblingAbove = parent.subviews.drop { $0 !== target }.dropFirst().first
    let wrapper = NSView(frame: parent.bounds)
    wrapper.wantsLayer = true
    parent.addSubview(wrapper)

    func degrees() -> CGFloat {
      let transform = (layer.presentation() ?? layer).transform
      return abs(atan2(transform.m12, transform.m11) * 180 / .pi)
    }
    func isTurning() -> Bool {
      (layer.animationKeys() ?? []).contains { $0.hasSuffix(".transform") }
    }

    for isFlipped in [true, false] {
      if !isFlipped {
        let frameInWrapper = parent.convert(originalFrame, to: wrapper)
        wrapper.addSubview(target)
        target.frame = frameInWrapper
        // AppKit moves the layer some time after the view.
        await sleepMs(150)
      }
      await navFixRun("animateTurnOf\(name)")
      let before = degrees()
      let superview = target.superview
      target.removeFromSuperview()
      superview?.addSubview(target)
      await sleepMs(300)
      let after = degrees()
      record(
        "navFix.turnContinuesAfterReturnOf\(name)In\(isFlipped ? "Flipped" : "Unflipped")Parent",
        passed: isTurning() && before > 1 && after > before && after < 170,
        detail: "from=\(before)° to=\(after)° turning=\(isTurning())"
      )
      if isFlipped {
        await navFixRun("resetTurnOf\(name)")
      }
    }

    // A superview with the other orientation needs other values, so the turn ends there and the view shows its end.
    target.removeFromSuperview()
    if let siblingAbove {
      parent.addSubview(target, positioned: .below, relativeTo: siblingAbove)
    } else {
      parent.addSubview(target)
    }
    target.frame = originalFrame
    await sleepMs(150)
    record(
      "navFix.turnEndsInOtherOrientationOf\(name)",
      passed: !isTurning() && abs(degrees() - 180) < 0.1,
      detail: "at=\(degrees())° turning=\(isTurning())"
    )
    await navFixRun("resetTurnOf\(name)")
    wrapper.removeFromSuperview()
  }

  /// Moves and rotates `target` inside a superview that is not flipped, as in a view hosted by AppKit. It still reports
  /// the frame Core Animation draws it at, and takes clicks at both edges of it. Core Animation flips the content first
  /// and transforms the result. The fixture has no such parent of its own, so the check puts one around the target.
  private func runTransformedInUnflippedParentCheck(target: NSView, window: NSWindow, contentView: NSView) async {
    guard let parent = target.superview, parent.isFlipped, target.isFlipped else {
      record("navFix.transformedInUnflippedParentFrame", passed: false, detail: "Tap target or its parent is not flipped")
      return
    }
    let originalFrame = target.frame
    let wrapper = NSView(frame: parent.bounds)
    wrapper.wantsLayer = true
    parent.addSubview(wrapper, positioned: .above, relativeTo: target)
    let frameInWrapper = parent.convert(originalFrame, to: wrapper)
    wrapper.addSubview(target)
    target.frame = frameInWrapper
    let tapsBefore = evalJS("String(globalThis.__nitroNavigationFixesBridge.tapTargetTaps())").flatMap(Int.init) ?? 0
    await navFixRun("transformTapTarget")

    let isTransformed = target.layer.map { !CATransform3DIsIdentity($0.transform) } ?? false
    let parentDisagrees = target.superview === wrapper && !wrapper.isFlipped
    var expected = CGRect.null
    var reported = CGRect.null
    if let layer = target.layer, let contentLayer = contentView.layer {
      expected = layer.convert(target.bounds, to: contentLayer)
      let json = evalJS("globalThis.__nitroNavigationFixesBridge.tapTargetFrame()") ?? "null"
      if let frame = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Double] {
        reported = CGRect(
          x: frame["x"] ?? .nan, y: frame["y"] ?? .nan, width: frame["width"] ?? .nan, height: frame["height"] ?? .nan
        )
      }
      // Off the center, so a rotation the wrong way round misses too.
      let bounds = target.bounds
      for point in [
        CGPoint(x: bounds.minX + bounds.width * 0.25, y: bounds.minY + 4),
        CGPoint(x: bounds.minX + bounds.width * 0.75, y: bounds.maxY - 4),
      ] {
        let drawnAt = layer.convert(point, to: contentLayer)
        sendClickAtWindowPoint(in: window, point: contentView.convert(drawnAt, to: nil))
        await sleepMs(120)
      }
    }
    let tapsAfter = evalJS("String(globalThis.__nitroNavigationFixesBridge.tapTargetTaps())").flatMap(Int.init) ?? 0
    let taps = tapsAfter - tapsBefore

    await navFixRun("resetTapTarget")
    parent.addSubview(target, positioned: .below, relativeTo: wrapper)
    target.frame = originalFrame
    wrapper.removeFromSuperview()

    let frameMatches = abs(reported.minX - expected.minX) < 0.5 && abs(reported.minY - expected.minY) < 0.5
      && abs(reported.width - expected.width) < 0.5 && abs(reported.height - expected.height) < 0.5
    let setUp = "transformed=\(isTransformed) parentDisagreesOnFlip=\(parentDisagrees)"
    record(
      "navFix.transformedInUnflippedParentFrame",
      passed: isTransformed && parentDisagrees && frameMatches,
      detail: "reported=\(reported) coreAnimation=\(expected) \(setUp)"
    )
    record(
      "navFix.transformedInUnflippedParentTaps",
      passed: isTransformed && parentDisagrees && taps == 2,
      detail: "taps=\(taps) of 2 \(setUp)"
    )
  }

  /// Under a superview that is not flipped, a view's transform and its animations still go the way they do on iOS:
  /// `translateY(12)` moves the view 12 points down, and a rotation turns it clockwise. Core Animation applies the
  /// layer's transform in the superview's orientation, so the renderer has to mirror it.
  private func runTransformDirectionInUnflippedParentCheck(target: NSView, contentView: NSView) async {
    guard let parent = target.superview, parent.isFlipped, target.isFlipped,
          let layer = target.layer, let contentLayer = contentView.layer else {
      record("navFix.translationInUnflippedParentMovesDown", passed: false, detail: "Tap target or its parent is not flipped")
      return
    }
    let originalFrame = target.frame
    let wrapper = NSView(frame: parent.bounds)
    wrapper.wantsLayer = true
    parent.addSubview(wrapper, positioned: .above, relativeTo: target)
    let frameInWrapper = parent.convert(originalFrame, to: wrapper)
    // AppKit moves the layer some time after the view, so wait for it before looking where the view is drawn.
    func moveIntoWrapper() async {
      wrapper.addSubview(target)
      target.frame = frameInWrapper
      await sleepMs(150)
    }
    func moveBack() async {
      parent.addSubview(target, positioned: .below, relativeTo: wrapper)
      target.frame = originalFrame
      await sleepMs(150)
    }
    // Where Core Animation draws the view, in the content view's coordinates, where y grows down.
    func drawn(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
      let bounds = target.bounds
      let point = CGPoint(x: bounds.minX + bounds.width * x, y: bounds.minY + bounds.height * y)
      return layer.convert(point, to: contentLayer)
    }
    func isNear(_ value: CGFloat, _ expected: CGFloat) -> Bool {
      abs(value - expected) < 0.5
    }

    await moveIntoWrapper()
    let untransformed = drawn(0.5, 0.5)
    await navFixRun("moveTapTargetDown")
    let movedBy = drawn(0.5, 0.5).y - untransformed.y
    // A move between superviews with different orientations keeps the direction.
    await moveBack()
    let movedByWhenFlipped = drawn(0.5, 0.5).y - untransformed.y
    await moveIntoWrapper()
    let movedByAfterReturn = drawn(0.5, 0.5).y - untransformed.y
    record(
      "navFix.translationInUnflippedParentMovesDown",
      passed: !wrapper.isFlipped && isNear(movedBy, 12) && isNear(movedByWhenFlipped, 12)
        && isNear(movedByAfterReturn, 12),
      detail: "movedBy=\(movedBy) flippedParent=\(movedByWhenFlipped) afterReturn=\(movedByAfterReturn) expected=12"
    )
    await navFixRun("resetTapTarget")

    // A quarter turn clockwise puts the right edge at the bottom.
    await navFixRun("turnTapTarget")
    let left = drawn(0, 0.5)
    let right = drawn(1, 0.5)
    record(
      "navFix.rotationInUnflippedParentTurnsClockwise",
      passed: !wrapper.isFlipped && isNear(right.x, left.x) && isNear(right.y - left.y, target.bounds.width),
      detail: "left=\(left) right=\(right) width=\(target.bounds.width)"
    )
    await navFixRun("resetTapTarget")

    // Both kinds of animation run from 4 to 12 points down. Stopped in place, the view stays where it was drawn and
    // reports that translation.
    for action in ["animateTapTargetDown", "springTapTargetDown"] {
      await navFixRun(action)
      let animation = (layer.animationKeys() ?? [])
        .compactMap { layer.animation(forKey: $0) as? CABasicAnimation }
        .first { $0.keyPath == "transform" }
      // The transform is in the wrapper's coordinates, where y grows up.
      let from = (animation?.fromValue as? NSValue).map { -$0.caTransform3DValue.m42 } ?? .nan
      let to = (animation?.toValue as? NSValue).map { -$0.caTransform3DValue.m42 } ?? .nan
      await navFixRun("stopTapTarget")
      let stoppedAt = drawn(0.5, 0.5).y - untransformed.y
      let reported = evalJS("String(globalThis.__nitroNavigationFixesBridge.tapTargetTranslationY())")
        .flatMap(Double.init) ?? .nan
      record(
        "navFix.\(action)InUnflippedParent",
        passed: !wrapper.isFlipped && isNear(from, 4) && isNear(to, 12)
          && stoppedAt > 3.5 && stoppedAt < 12 && isNear(stoppedAt, reported),
        detail: "from=\(from) to=\(to) stoppedAt=\(stoppedAt) reported=\(reported)"
      )
      await navFixRun("resetTapTarget")
    }

    await moveBack()
    wrapper.removeFromSuperview()
  }

  private func runStackFixtureChecks(window: NSWindow, contentView: NSView) async {
    // The fixture replaces the gallery; going back to a tab without a navigator shows the window as it was.
    guard await clickTab("Tab:Counter", in: window, contentView: contentView) else { return }
    let originalTitle = window.title
    let originalToolbar = window.toolbar
    _ = evalJS("globalThis.__nitroMountNavigationFixes(true); 'ok'")
    await sleepMs(500)
    let backID = "NitroNavigationStackBack"

    await runTabContentGeometryCheck(window: window, contentView: contentView)
    await runTabBarChecks(contentView: contentView)

    // Each tab's stack owns the toolbar only while it is on screen.
    await navFixRun("firstPush")
    let backOnFirst = toolbarItemIDs(window).contains(backID)
    await navFixRun("showSecondTab")
    let noBackOnSecond = !toolbarItemIDs(window).contains(backID)
    record(
      "navFix.stackToolbarFollowsVisibleTab",
      passed: backOnFirst && noBackOnSecond,
      detail: "backOnFirst=\(backOnFirst) noBackOnSecond=\(noBackOnSecond) items=\(toolbarItemIDs(window))"
    )

    // A sheet pushed while its stack is off screen opens once the stack is shown.
    await navFixRun("firstOpenSheet")
    let noSheetWhileHidden = window.attachedSheet == nil
    await navFixRun("showFirstTab")
    let sheetAfterReturn = window.attachedSheet != nil
    record(
      "navFix.sheetPresentedWhenStackShown",
      passed: noSheetWhileHidden && sheetAfterReturn,
      detail: "noSheetWhileHidden=\(noSheetWhileHidden) sheetAfterReturn=\(sheetAfterReturn) routes=\(navFixSnapshot().routes["first"] ?? [])"
    )

    // Hiding the app (Cmd+H) orders the window and its sheet out; that is not the user closing the sheet.
    // The self-test app is an accessory app, where `NSApp.hide` may do nothing, so order the window out directly.
    let sheetBeforeHide = window.attachedSheet
    window.orderOut(nil)
    await sleepMs(400)
    let hiddenWhileOut = sheetBeforeHide?.isVisible == false && !window.isVisible
    window.orderFront(nil)
    await sleepMs(400)
    let sheet = window.attachedSheet
    let routesAfterHide = navFixSnapshot().routes["first"] ?? []
    record(
      "navFix.sheetSurvivesAppHide",
      passed: hiddenWhileOut && sheet != nil && sheet?.isVisible == true && routesAfterHide.last == "FirstSheet",
      detail: "hiddenWhileOut=\(hiddenWhileOut) sheet=\(sheet != nil) visible=\(sheet?.isVisible == true) routes=\(routesAfterHide)"
    )

    // The sheet shows its title and a close button, and its screen gets key presses.
    let header = sheet?.contentView.flatMap { root in
      allSubviews(in: root).first { $0.identifier?.rawValue == "NitroSheetHeader" }
    }
    let hasTitle = sheetTexts(sheet).contains("NavFix Sheet")
    let closeButton = sheet?.contentView.flatMap { root in
      allSubviews(in: root).first { $0.identifier?.rawValue == "NitroSheetCloseButton" } as? NSButton
    }
    if let sheet {
      sendKeyDown(in: sheet, characters: "u", keyCode: 32)
      sendKeyDown(in: sheet, characters: "k", keyCode: 40)
    }
    await sleepMs(80)
    let sheetPresses = navFixSnapshot().presses
    record(
      "navFix.sheetHeaderAndKeys",
      passed: header?.isHidden == false && hasTitle && closeButton != nil
        && sheetPresses["firstSheet"] == 1 && sheetPresses["firstHome"] == nil,
      detail: "header=\(header != nil) title=\(hasTitle) close=\(closeButton != nil) presses=\(sheetPresses)"
    )

    // Escape while typing in the sheet's field stays in the field. When focus leaves the field and the sheet
    // window is left as its own first responder, the sheet takes key focus back, so keys and Escape still work.
    var sheetKeepsFocus = false
    var fieldEscapeKeptSheet = false
    if let sheet, let field = sheet.contentView.flatMap({ allSubviews(in: $0).first { $0 is NSTextView } }) {
      sheet.makeFirstResponder(field)
      sendKeyDown(in: sheet, characters: "\u{1b}", keyCode: 53)
      await sleepMs(300)
      fieldEscapeKeptSheet = window.attachedSheet === sheet
      sheet.makeFirstResponder(nil)
      await sleepMs(150)
      sendKeyDown(in: sheet, characters: "u", keyCode: 32)
      await sleepMs(80)
      sheetKeepsFocus = sheet.firstResponder !== sheet && navFixSnapshot().presses["firstSheet"] == 2
    }
    record(
      "navFix.sheetFocusAndFieldEscape",
      passed: fieldEscapeKeptSheet && sheetKeepsFocus,
      detail: "fieldEscapeKeptSheet=\(fieldEscapeKeptSheet) keepsFocus=\(sheetKeepsFocus) presses=\(navFixSnapshot().presses)"
    )

    // Escape closes the sheet and pops its route.
    if let sheet {
      sendKeyDown(in: sheet, characters: "\u{1b}", keyCode: 53)
    }
    await sleepMs(500)
    let routesAfterEscape = navFixSnapshot().routes["first"] ?? []
    let escapeClosed = window.attachedSheet == nil && routesAfterEscape == ["FirstHome", "FirstDetail"]

    // So does the close button.
    await navFixRun("firstOpenSheet")
    let reopened = window.attachedSheet
    let reopenedClose = reopened?.contentView.flatMap { root in
      allSubviews(in: root).first { $0.identifier?.rawValue == "NitroSheetCloseButton" } as? NSButton
    }
    reopenedClose?.performClick(nil)
    await sleepMs(500)
    let routesAfterClose = navFixSnapshot().routes["first"] ?? []
    let closeButtonClosed = reopened != nil && window.attachedSheet == nil
      && routesAfterClose == ["FirstHome", "FirstDetail"]
    record(
      "navFix.sheetUserDismissal",
      passed: escapeClosed && closeButtonClosed,
      detail: "escape=\(escapeClosed) \(routesAfterEscape) closeButton=\(closeButtonClosed) \(routesAfterClose)"
    )

    // Escape while typing in a field stays in the field and does not go back.
    let detailField = allSubviews(in: contentView).first { $0 is NSTextView && !$0.isHiddenOrHasHiddenAncestor }
    var fieldEscapeStayed = false
    if let detailField {
      window.makeFirstResponder(detailField)
      sendKeyDown(in: window, characters: "\u{1b}", keyCode: 53)
      await sleepMs(300)
      fieldEscapeStayed = navFixSnapshot().routes["first"] == ["FirstHome", "FirstDetail"]
    }
    record(
      "navFix.escapeInTextFieldDoesNotGoBack",
      passed: detailField != nil && fieldEscapeStayed,
      detail: "field=\(detailField != nil) routes=\(navFixSnapshot().routes["first"] ?? [])"
    )

    // Escape under a full-window modal stays inside the modal and never pops the stack beneath it.
    await navFixRun("firstPresentModal")
    let modalShown = presentedModalViews(in: window).count == 1
    window.makeFirstResponder(nil)
    sendKeyDown(in: window, characters: "\u{1b}", keyCode: 53)
    await sleepMs(300)
    let routesUnderModal = navFixSnapshot().routes["first"] ?? []
    let modalStillShown = presentedModalViews(in: window).count == 1
    record(
      "navFix.escapeUnderModalKeepsStack",
      passed: modalShown && modalStillShown && routesUnderModal == ["FirstHome", "FirstDetail"],
      detail: "shown=\(modalShown) stillShown=\(modalStillShown) routes=\(routesUnderModal)"
    )

    // Presenting the modal again while it fades out keeps it on screen.
    await navFixRun("firstRepresentDuringFade")
    await sleepMs(400)
    let modalsAfterFade = presentedModalViews(in: window)
    record(
      "navFix.representDuringFadeKeepsModal",
      passed: modalsAfterFade.count == 1 && modalsAfterFade.first?.alphaValue == 1,
      detail: "modals=\(modalsAfterFade.count) alpha=\(String(describing: modalsAfterFade.first?.alphaValue))"
    )
    await navFixRun("firstDismissModal")

    // A covered screen gets no key presses; Escape with nothing focused goes back.
    window.makeFirstResponder(nil)
    sendKeyDown(in: window, characters: "k", keyCode: 40)
    await sleepMs(60)
    let coveredPresses = navFixSnapshot().presses["firstHome"] ?? 0
    window.makeFirstResponder(nil)
    sendKeyDown(in: window, characters: "\u{1b}", keyCode: 53)
    await sleepMs(400)
    let routesAfterWindowEscape = navFixSnapshot().routes["first"] ?? []
    sendKeyDown(in: window, characters: "k", keyCode: 40)
    await sleepMs(60)
    let visiblePresses = navFixSnapshot().presses["firstHome"] ?? 0
    record(
      "navFix.keysSkipCoveredScreensAndEscapeGoesBack",
      passed: coveredPresses == 0 && routesAfterWindowEscape == ["FirstHome"] && visiblePresses == 1,
      detail: "covered=\(coveredPresses) routes=\(routesAfterWindowEscape) visible=\(visiblePresses)"
    )

    // Removing a sheet's route from JavaScript closes the sheet.
    await navFixRun("firstOpenSheet")
    let openedForRemoval = window.attachedSheet != nil
    await navFixRun("firstPopToTop")
    await sleepMs(200)
    record(
      "navFix.sheetClosesWhenRouteRemoved",
      passed: openedForRemoval && window.attachedSheet == nil && navFixSnapshot().routes["first"] == ["FirstHome"],
      detail: "opened=\(openedForRemoval) sheet=\(window.attachedSheet != nil) routes=\(navFixSnapshot().routes["first"] ?? [])"
    )

    // In nested stacks the innermost screen gets keys first, and Cmd+[ pops the inner stack.
    await navFixRun("showSecondTab")
    await navFixRun("secondPush")
    await navFixRun("innerPush")
    sendKeyDown(in: window, characters: "j", keyCode: 38)
    await sleepMs(60)
    let nestedPresses = navFixSnapshot().presses
    sendKeyDown(in: window, characters: "[", keyCode: 33, modifiers: [.command])
    await sleepMs(400)
    let nestedRoutes = navFixSnapshot().routes
    record(
      "navFix.nestedStackGetsKeysAndBackFirst",
      passed: nestedPresses["innerDetail"] == 1 && nestedPresses["fixtureRoot"] == nil
        && nestedRoutes["inner"] == ["InnerHome"] && nestedRoutes["second"] == ["SecondHome", "SecondDetail"],
      detail: "presses=\(nestedPresses) routes=\(nestedRoutes)"
    )

    // The toolbar Back button belongs to the innermost stack that can go back.
    await navFixRun("innerPush")
    let pressBack = { [self] () -> Bool in
      guard let item = window.toolbar?.items.first(where: { $0.itemIdentifier.rawValue == backID }),
            let button = item.view as? NSButton else { return false }
      button.performClick(nil)
      return true
    }
    let firstBack = pressBack()
    await sleepMs(400)
    let afterFirstBack = navFixSnapshot().routes
    let secondBack = pressBack()
    await sleepMs(400)
    let afterSecondBack = navFixSnapshot().routes
    record(
      "navFix.toolbarBackPopsInnermostStack",
      passed: firstBack && afterFirstBack["inner"] == ["InnerHome"] && afterFirstBack["second"] == ["SecondHome", "SecondDetail"]
        && secondBack && afterSecondBack["second"] == ["SecondHome"],
      detail: "first=\(firstBack) \(afterFirstBack) second=\(secondBack) \(afterSecondBack)"
    )

    // A listener for "UIKeyInputEscape" gets Escape, as on iOS, instead of the stack going back.
    window.makeFirstResponder(nil)
    sendKeyDown(in: window, characters: "\u{1b}", keyCode: 53)
    await sleepMs(150)
    let escapePresses = navFixSnapshot().presses["secondHomeEscape"] ?? 0
    record(
      "navFix.escapeListenerByUIKitName",
      passed: escapePresses == 1 && navFixSnapshot().routes["second"] == ["SecondHome"],
      detail: "presses=\(escapePresses) routes=\(navFixSnapshot().routes["second"] ?? [])"
    )

    await runHiddenScreenImageChecks(window: window)

    // A one-screen stack wrapping a split leaves the toolbar to the split.
    await navFixRun("showThirdTab")
    await sleepMs(200)
    let splitToolbar = window.toolbar?.identifier.hasPrefix("NitroNavigationSplitToolbar.") == true
    let splitToggle = toolbarItemIDs(window).contains(NSToolbarItem.Identifier.toggleSidebar.rawValue)
    record(
      "navFix.splitInsideStackOwnsToolbar",
      passed: splitToolbar && splitToggle && window.title == "NavFix Split Detail",
      detail: "toolbar=\(String(describing: window.toolbar?.identifier)) items=\(toolbarItemIDs(window)) title=\(window.title)"
    )

    _ = evalJS("globalThis.__nitroMountNavigationFixes(false); 'ok'")
    await sleepMs(400)
    record(
      "navFix.stackRestoresWindowChrome",
      passed: window.toolbar === originalToolbar && window.title == originalTitle,
      detail: "toolbar=\(String(describing: window.toolbar?.identifier)) title=\(window.title) original=\(originalTitle)"
    )
  }

  /// Views of controllers presented with `ViewController.present` that are on screen in `window`.
  private func presentedModalViews(in window: NSWindow) -> [NSView] {
    var views: [NSView] = []
    func visit(_ controller: NSViewController) {
      for presented in controller.presentedViewControllers ?? [] where presented.isViewLoaded {
        if presented.view.window === window { views.append(presented.view) }
        visit(presented)
      }
      controller.children.forEach(visit)
    }
    window.contentViewController.map(visit)
    return views
  }

  #if DEBUG
    /// The launcher stores what was typed in the form the bundle loader accepts.
    private func runServerURLCheck() async {
      let normalized = NitroDevUIPreview.serverURL(from: "HTTP://127.0.0.1:1") ?? "nil"
      let bare = NitroDevUIPreview.serverURL(from: "localhost:8081") ?? "nil"
      var loadError = "none"
      do {
        _ = try await DevBundleLoader.load(from: normalized)
      } catch let error as URLError {
        loadError = "\(error.code.rawValue)"
      } catch {
        loadError = "\(error)"
      }
      record(
        "navFix.devServerURLScheme",
        passed: normalized == "http://127.0.0.1:1" && bare == "http://localhost:8081"
          && loadError != "\(URLError.Code.badURL.rawValue)",
        detail: "normalized=\(normalized) bare=\(bare) loadError=\(loadError)"
      )
    }
  #endif

  /// The main window, closed and shown again from the Dock, is listed in its scene again.
  private func runReopenedWindowRejoinsSceneCheck() async {
    guard let window = delegate.window else { return }
    let quitPolicy = delegate.shouldTerminateAfterLastWindowClosedHandler
    delegate.shouldTerminateAfterLastWindowClosedHandler = { false }
    let listedBefore = NitroWindowSceneDiagnostics.sceneWindows(of: window)?.contains { $0 === window } == true
    window.close()
    await sleepMs(150)
    let stateWhileClosed = takeAppState()
    let listedWhileClosed = NitroWindowSceneDiagnostics.sceneWindows(of: window)?.contains { $0 === window } == true
    delegate.reopenMainWindow()
    await sleepMs(200)
    let listedAfterReopen = NitroWindowSceneDiagnostics.sceneWindows(of: window)?.contains { $0 === window } == true
    let stateAfterReopen = takeAppState()
    delegate.shouldTerminateAfterLastWindowClosedHandler = quitPolicy
    // Without an open window the scene is in the background. It comes back through `foreground-inactive`.
    record(
      "appState.sceneFollowsWindow",
      passed: stateWhileClosed?.scene == "background" && stateWhileClosed?.sceneStates.last == "background"
        && stateAfterReopen?.sceneStates.first == "foreground-inactive"
        && stateAfterReopen?.scene == (NSApp.isActive ? "foreground-active" : "foreground-inactive"),
      detail: "whileClosed=\(stateWhileClosed?.sceneStates ?? []) afterReopen=\(stateAfterReopen?.sceneStates ?? [])"
    )
    record(
      "navFix.reopenedWindowRejoinsScene",
      passed: listedBefore && !listedWhileClosed && listedAfterReopen && window.isVisible,
      detail: "before=\(listedBefore) whileClosed=\(listedWhileClosed) afterReopen=\(listedAfterReopen) visible=\(window.isVisible)"
    )
  }

  // MARK: - Reload

  /// A reload keeps the main window's frame, and closing the old window for it does not quit the app.
  private func runReloadKeepsWindowCheck() async {
    guard let original = delegate.window else { return }
    let quitPolicy = delegate.shouldTerminateAfterLastWindowClosedHandler
    // A reload closes the only window; with this policy that used to quit the app.
    delegate.shouldTerminateAfterLastWindowClosedHandler = { true }
    var moved = NSRect(x: original.frame.minX + 37, y: original.frame.minY - 23, width: 810, height: 590)
    // A window that hangs off the screen is put back on it when it is shown again, so the frame to keep is inside
    // the screen wherever the window was before, such as after a drag to the screen's edge.
    if let visible = (original.screen ?? NSScreen.main)?.visibleFrame {
      moved.origin.x = max(visible.minX, min(moved.minX, visible.maxX - moved.width))
      moved.origin.y = max(visible.minY, min(moved.minY, visible.maxY - moved.height))
    }
    original.setFrame(moved, display: true)
    let expected = original.frame
    delegate.reloadRuntime()
    // A Debug reload evaluates the whole bundle again, so it gets five seconds.
    let reloaded = await waitFor(attempts: 200) { () -> NSWindow? in
      guard let window = self.delegate.window, window !== original else { return nil }
      return window
    }
    // The reload sets the frame before it shows the new window, so it is read as soon as that window is there and
    // again after the wait: the detail then says whether a wrong frame was wrong from the start or moved later.
    let restored = reloaded?.frame
    // Time for AppKit to act on the old window closing. Quitting would end the run before it reports.
    await sleepMs(300)
    delegate.shouldTerminateAfterLastWindowClosedHandler = quitPolicy
    let current = delegate.window
    let stillOpen = reloaded != nil && current === reloaded && current?.isVisible == true
    record(
      "navFix.reloadKeepsWindowFrame",
      passed: restored == expected && current?.frame == expected && stillOpen,
      detail: "expected=\(expected) restored=\(String(describing: restored)) "
        + "afterWait=\(String(describing: current?.frame)) stillOpen=\(stillOpen)"
    )
  }
}
