import AppKit
import Foundation
import NitroUIApp
import NitroUINavigation
#if DEBUG
  @_spi(Testing) import NitroUIDev
#endif
@_spi(Testing) import NitroUIRenderer
import QuartzCore

extension SelfTestRunner {
  func runParityChecks(window: NSWindow, contentView: NSView) async {
    await runSplashScreenCheck(contentView: contentView)
    await runKeyboardDismissCheck(window: window, contentView: contentView)
    await runListPullToRefreshCheck(window: window, contentView: contentView)
    await runParityNavigationAndAnimationsChecks(window: window, contentView: contentView)
    await runAccessibilityTreeAndKeyboardFocusChecks(window: window, contentView: contentView)
  }

  // MARK: - 1. Window Splash Screen

  private func runSplashScreenCheck(contentView: NSView) async {
    let showRes = evalJS("globalThis.__nitroParityBridge.showSplash('AppIcon')") ?? ""
    await sleepMs(60)
    contentView.layoutSubtreeIfNeeded()
    let overlayShown = allSubviews(in: contentView).first {
      $0.accessibilityIdentifier() == "NitroSplashScreenOverlay"
    }
    let shownWithSize = (overlayShown?.bounds.width ?? 0) > 100 && (overlayShown?.bounds.height ?? 0) > 100

    let hideRes = evalJS("globalThis.__nitroParityBridge.hideSplash()") ?? ""
    await sleepMs(40)
    let overlayRemoved = allSubviews(in: contentView).contains {
      $0.accessibilityIdentifier() == "NitroSplashScreenOverlay"
    } == false

    let missingRes = evalJS("globalThis.__nitroParityBridge.showSplash('MissingSplashResource_XYZ_999')") ?? ""
    let missingErrored = missingRes.hasPrefix("error:")

    record(
      "parity.splashScreen",
      passed: showRes == "ok" && shownWithSize && hideRes == "ok" && overlayRemoved && missingErrored,
      detail: "show=\(showRes) sized=\(shownWithSize) hide=\(hideRes) removed=\(overlayRemoved) missing=\(missingRes)"
    )
  }

  // MARK: - 2. Keyboard.dismiss

  private func runKeyboardDismissCheck(window: NSWindow, contentView: NSView) async {
    guard await clickTab("Tab:Inputs", in: window, contentView: contentView) else { return }
    let editors = allSubviews(in: contentView).compactMap { $0 as? NSTextView }
    guard let editor1 = editors.first else {
      record("parity.keyboard.dismiss", passed: false, detail: "Missing TextInput editor1")
      return
    }

    _ = window.makeFirstResponder(editor1)
    await sleepMs(40)
    let initiallyFocused = window.firstResponder === editor1

    // keepFocus: true resolves while keeping editor1 focused
    _ = evalJS("globalThis.__nitroParityBridge.dismissKeyboard(true); 'ok'")
    var keepFocusResult = ""
    for _ in 0 ..< 40 {
      if let res = evalJS("globalThis.__nitroParityBridge.getKeyboardDismissResult()"), !res.isEmpty {
        keepFocusResult = res
        break
      }
      await sleepMs(20)
    }
    let stillFocused = window.firstResponder === editor1

    // keepFocus: false resolves and resigns editor1 as first responder
    _ = evalJS("globalThis.__nitroParityBridge.dismissKeyboard(false); 'ok'")
    var blurResult = ""
    for _ in 0 ..< 40 {
      if let res = evalJS("globalThis.__nitroParityBridge.getKeyboardDismissResult()"), !res.isEmpty {
        blurResult = res
        break
      }
      await sleepMs(20)
    }
    let resignedFocus = window.firstResponder !== editor1

    record(
      "parity.keyboard.dismiss",
      passed: initiallyFocused && keepFocusResult == "resolved" && stillFocused
        && blurResult == "resolved" && resignedFocus,
      detail: "initFocused=\(initiallyFocused) keepRes=\(keepFocusResult) stillFocused=\(stillFocused) blurRes=\(blurResult) resigned=\(resignedFocus)"
    )
  }

  // MARK: - 3. ListView Trackpad Pull-to-Refresh

  private func runListPullToRefreshCheck(window: NSWindow, contentView: NSView) async {
    guard await clickTab("Tab:List", in: window, contentView: contentView) else { return }
    await sleepMs(100)
    NitroListDiagnostics.scrollList(at: 0, in: contentView, to: .zero)
    await sleepMs(50)
    _ = evalJS("globalThis.__nitroListBridge.resetRefreshCount(); 'ok'")

    let refreshCount = { Int(self.evalJS("String(globalThis.__nitroListBridge.getRefreshCount())") ?? "-1") ?? -1 }
    let shortPull = NitroListDiagnostics.triggerTrackpadOverscroll(at: 0, in: contentView, distance: 60)
    await sleepMs(120)
    let afterShortPull = refreshCount()
    let flick = NitroListDiagnostics.triggerTrackpadOverscroll(at: 0, in: contentView, distance: 400, momentum: true)
    await sleepMs(120)
    let afterFlick = refreshCount()
    let pull = NitroListDiagnostics.triggerTrackpadOverscroll(at: 0, in: contentView, distance: 160)
    await sleepMs(120)
    let afterPull = refreshCount()

    record(
      "parity.list.trackpadPullToRefresh",
      passed: shortPull && flick && pull && afterShortPull == 0 && afterFlick == 0 && afterPull == 1,
      detail: "dispatched=\(shortPull && flick && pull) shortPull=\(afterShortPull) flick=\(afterFlick) pull=\(afterPull)"
    )
  }

  // MARK: - 4 & 5. NavigationSharedElement, Sheet/Header Options & Animated Gradient/Shadow/Tint/Corner

  private func runParityNavigationAndAnimationsChecks(window: NSWindow, contentView: NSView) async {
    guard await clickTab("Tab:Parity", in: window, contentView: contentView) else { return }
    await sleepMs(220)
    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()

    // 4a. Verify animated gradient, GPU boxShadow, ImageView tintColor, dropShadow, and cornerRadius
    let activeKeyPaths: (CALayer) -> [String] = { layer in
      (layer.animationKeys() ?? []).compactMap { key in
        (layer.animation(forKey: key) as? CAPropertyAnimation)?.keyPath
      }
    }
    let startAnimRes = evalJS("globalThis.__nitroParityBridge.startAnimatedPropsTest()") ?? ""
    await sleepMs(80)
    let layers = collectLayers(contentView.layer)
    let gradientAnimated = layers.contains { layer in
      (layer is CAGradientLayer) && activeKeyPaths(layer).contains("colors")
    }
    let boxShadowAnimated = layers.contains { layer in
      let paths = activeKeyPaths(layer)
      return layer.shadowPath != nil && (paths.contains("shadowRadius") || paths.contains("shadowColor"))
    }
    let imageViews = allSubviews(in: contentView).filter {
      String(describing: type(of: $0)) == "NitroImageView"
    }
    let imageSublayers = imageViews.flatMap { collectLayers($0.layer) }
    let imageTintAnimated = imageSublayers.contains { activeKeyPaths($0).contains("backgroundColor") }
    let imageDropShadowAnimated = imageSublayers.contains {
      let paths = activeKeyPaths($0)
      return paths.contains("shadowRadius") || paths.contains("shadowColor")
    }
    let imageCornerAnimated = imageSublayers.contains { activeKeyPaths($0).contains("cornerRadius") }
    _ = evalJS("globalThis.__nitroParityBridge.stopAnimatedPropsTest(); 'ok'")
    await sleepMs(40)

    record(
      "parity.animations.gradientShadowTintCorner",
      passed: startAnimRes == "ok" && gradientAnimated && boxShadowAnimated
        && imageTintAnimated && imageDropShadowAnimated && imageCornerAnimated,
      detail: "start=\(startAnimRes) grad=\(gradientAnimated) boxShadow=\(boxShadowAnimated) imgTint=\(imageTintAnimated) imgShadow=\(imageDropShadowAnimated) imgCorner=\(imageCornerAnimated) imgViews=\(imageViews.count)"
    )

    // 4b. NavigationSharedElement push/pop zoom transition + headerTintColor + headerShown + sheet options
    let homeSharedPresent = allSubviews(in: contentView).contains {
      $0.identifier?.rawValue == "NitroSharedElement:hero-badge"
    }
    _ = evalJS("globalThis.__nitroParityBridge.pushDetail(); 'ok'")
    var pushOverlayActive = false
    for _ in 0 ..< 12 {
      await sleepMs(15)
      if let overlay = allSubviews(in: contentView).first(where: {
        $0.identifier?.rawValue == "NitroSharedElementOverlay"
      }) as? NSImageView, overlay.image != nil {
        pushOverlayActive = true
        break
      }
    }

    await sleepMs(380)
    contentView.layoutSubtreeIfNeeded()
    let detailVisible = findText(in: contentView, prefix: "Parity Detail Screen") != nil
    let pushOverlayCleaned = allSubviews(in: contentView).contains {
      $0.identifier?.rawValue == "NitroSharedElementOverlay"
    } == false
    let destSharedPresent = allSubviews(in: contentView).contains {
      $0.identifier?.rawValue == "NitroSharedElement:hero-badge" && $0.alphaValue > 0.9
    }

    // Verify headerTintColor (#dc2626 -> reddish NSColor) applied to stack toolbar back button
    var headerTintApplied = false
    if let toolbar = window.toolbar {
      for item in toolbar.items {
        if let btn = item.view as? NSButton,
           let tint = btn.contentTintColor?.usingColorSpace(.sRGB),
           tint.redComponent > 0.7 && tint.greenComponent < 0.3 {
          headerTintApplied = true
        }
      }
    }

    // Pop back -> verify shared-element reverse transition overlay runs and cleans up
    _ = evalJS("globalThis.__nitroParityBridge.goBack(); 'ok'")
    var popOverlayActive = false
    for _ in 0 ..< 12 {
      await sleepMs(15)
      if let overlay = allSubviews(in: contentView).first(where: {
        $0.identifier?.rawValue == "NitroSharedElementOverlay"
      }) as? NSImageView, overlay.image != nil {
        popOverlayActive = true
        break
      }
    }
    await sleepMs(380)
    let returnedHome = findText(in: contentView, prefix: "Parity Home Screen") != nil
    let popOverlayCleaned = allSubviews(in: contentView).contains {
      $0.identifier?.rawValue == "NitroSharedElementOverlay"
    } == false

    record(
      "parity.navigation.sharedElementAndHeaderTint",
      passed: homeSharedPresent && pushOverlayActive && detailVisible && pushOverlayCleaned
        && destSharedPresent && headerTintApplied && popOverlayActive && returnedHome && popOverlayCleaned,
      detail: "homeSE=\(homeSharedPresent) pushOverlay=\(pushOverlayActive) detail=\(detailVisible) pushCleaned=\(pushOverlayCleaned) destSE=\(destSharedPresent) tint=\(headerTintApplied) popOverlay=\(popOverlayActive) home=\(returnedHome) popCleaned=\(popOverlayCleaned)"
    )

    // headerShown: false hides back toolbar item and clears window title
    _ = evalJS("globalThis.__nitroParityBridge.pushHiddenHeader(); 'ok'")
    await sleepMs(160)
    let hiddenScreenVisible = findText(in: contentView, prefix: "Parity Hidden Header Screen") != nil
    let backItemHidden = (window.toolbar?.items.contains {
      $0.itemIdentifier.rawValue == "NitroNavigationStackBack"
    } ?? false) == false
    let titleCleared = window.title.isEmpty
    _ = evalJS("globalThis.__nitroParityBridge.goBack(); 'ok'")
    await sleepMs(160)

    // Modal sheet with detents [0.45, 0.85], grabber visible, cornerRadius 18
    _ = evalJS("globalThis.__nitroParityBridge.openSheet(); 'ok'")
    await sleepMs(260)
    var sheetPresented = false
    var sheetDetentOk = false
    var sheetGrabberOk = false
    var sheetCornerOk = false
    if let sheet = window.attachedSheet, let sheetContent = sheet.contentView {
      sheetPresented = true
      let expectedHeight = max(200, round(contentView.bounds.height * 0.45))
      sheetDetentOk = abs(sheetContent.bounds.height - expectedHeight) <= 32
      let grabber = allSubviews(in: sheetContent).first {
        $0.identifier?.rawValue == "NitroSheetGrabber"
      }
      sheetGrabberOk = grabber != nil && grabber?.isHidden == false
      sheetCornerOk = abs((sheetContent.layer?.cornerRadius ?? 0) - 18) < 0.5
    }
    _ = evalJS("globalThis.__nitroParityBridge.goBack(); 'ok'")
    await sleepMs(260)
    let sheetDismissed = window.attachedSheet == nil

    record(
      "parity.navigation.headerShownAndSheetOptions",
      passed: hiddenScreenVisible && backItemHidden && titleCleared
        && sheetPresented && sheetDetentOk && sheetGrabberOk && sheetCornerOk && sheetDismissed,
      detail: "hiddenScreen=\(hiddenScreenVisible) backHidden=\(backItemHidden) titleCleared=\(titleCleared) sheet=\(sheetPresented) detent=\(sheetDetentOk) grabber=\(sheetGrabberOk) corner18=\(sheetCornerOk) dismissed=\(sheetDismissed)"
    )
  }

  // MARK: - 6. In-Process Accessibility Tree Dump & Keyboard Pressable Focus

  private func collectAccessibilityRoles(from element: AnyObject, depth: Int = 0, out: inout [String]) {
    guard depth < 24 else { return }
    if let view = element as? NSView {
      if view.isAccessibilityElement(), let role = view.accessibilityRole() {
        let label = view.accessibilityLabel() ?? (view.accessibilityValue() as? String) ?? ""
        out.append("\(role.rawValue):\(label.prefix(24))")
      }
      if let children = view.accessibilityChildren() {
        for child in children {
          collectAccessibilityRoles(from: child as AnyObject, depth: depth + 1, out: &out)
        }
      }
    }
  }

  private func runAccessibilityTreeAndKeyboardFocusChecks(window: NSWindow, contentView: NSView) async {
    // 1. Dump AX roles on List tab and verify .list + .row exist
    var listRoles: [String] = []
    if await clickTab("Tab:List", in: window, contentView: contentView) {
      await sleepMs(100)
      collectAccessibilityRoles(from: contentView, out: &listRoles)
    }
    let hasListRole = listRoles.contains { $0.hasPrefix("AXList:") }
    let hasRowRole = listRoles.contains { $0.hasPrefix("AXRow:") }

    // 2. Counter tab: dump AX tree + focus pressable button + activate via Space & Return + Tab away
    var counterRoles: [String] = []
    var pressableFocusable = false
    var focusRingVisible = false
    var spaceActivated = false
    var returnActivated = false
    var tabMovedFocus = false
    var clickKeepsFocus = false

    if await clickTab("Tab:Counter", in: window, contentView: contentView) {
      await sleepMs(100)
      collectAccessibilityRoles(from: contentView, out: &counterRoles)
      if let incBtn = findViewContainingText(in: contentView, exact: "Increment Counter") {
        let parseCount = { () -> Int in
          let raw = self.findText(in: contentView, prefix: "Count: ") ?? ""
          return Int(raw.replacingOccurrences(of: "Count: ", with: "")) ?? -1
        }
        let startCount = parseCount()
        pressableFocusable = incBtn.acceptsFirstResponder && incBtn.canBecomeKeyView
        let became = window.makeFirstResponder(incBtn)
        await sleepMs(50)
        focusRingVisible = became && window.firstResponder === incBtn
          && incBtn.focusRingMaskBounds == incBtn.bounds && !incBtn.bounds.isEmpty

        sendKeyDown(in: window, characters: " ", keyCode: 49)
        await sleepMs(80)
        let afterSpace = parseCount()
        spaceActivated = afterSpace == startCount + 1

        sendKeyDown(in: window, characters: "\r", keyCode: 36)
        await sleepMs(80)
        let afterReturn = parseCount()
        returnActivated = afterReturn == startCount + 2

        sendKeyDown(in: window, characters: "\t", keyCode: 48)
        await sleepMs(50)
        tabMovedFocus = window.firstResponder !== incBtn && (window.firstResponder is NSView)

        window.makeFirstResponder(nil)
        let beforeClick = parseCount()
        let point = incBtn.convert(NSPoint(x: incBtn.bounds.midX, y: incBtn.bounds.midY), to: nil)
        for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
          if let event = NSEvent.mouseEvent(
            with: type, location: point, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
            windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1
          ) {
            NSApp.postEvent(event, atStart: false)
          }
        }
        await sleepMs(150)
        clickKeepsFocus = parseCount() == beforeClick + 1 && window.firstResponder !== incBtn
      }
    }

    let hasButtonRole = counterRoles.contains { $0.hasPrefix("AXButton:") }
    let hasStaticTextRole = counterRoles.contains { $0.hasPrefix("AXStaticText:") }

    record(
      "parity.accessibility.treeAndKeyboardFocus",
      passed: hasListRole && hasRowRole && hasButtonRole && hasStaticTextRole
        && pressableFocusable && focusRingVisible && spaceActivated && returnActivated && tabMovedFocus && clickKeepsFocus,
      detail: "listAX=\(hasListRole)/\(hasRowRole) counterAX=\(hasButtonRole)/\(hasStaticTextRole)(total=\(counterRoles.count)) focusable=\(pressableFocusable) ring=\(focusRingVisible) space=\(spaceActivated) return=\(returnActivated) tabMoved=\(tabMovedFocus) clickKeepsFocus=\(clickKeepsFocus)"
    )
  }

  // MARK: - A5: Light & Dark Dev UI Captures (Debug only)

  #if DEBUG
  private func sampleBackgroundLuminance(of view: NSView) -> Double {
    let bounds = view.bounds
    guard bounds.width > 16, bounds.height > 16,
          let rep = view.bitmapImageRepForCachingDisplay(in: bounds) else {
      return -1
    }
    view.cacheDisplay(in: bounds, to: rep)
    let w = rep.pixelsWide
    let h = rep.pixelsHigh
    guard w > 12, h > 12 else { return -1 }
    // Sample near corners inside border to measure actual surface background luminance
    let points = [
      (x: min(w - 1, max(0, w / 6)), y: min(h - 1, max(0, h / 6))),
      (x: min(w - 1, max(0, (w * 5) / 6)), y: min(h - 1, max(0, h / 6))),
      (x: min(w - 1, max(0, w / 6)), y: min(h - 1, max(0, (h * 5) / 6))),
      (x: min(w - 1, max(0, (w * 5) / 6)), y: min(h - 1, max(0, (h * 5) / 6))),
    ]
    var sum = 0.0
    var count = 0.0
    for pt in points {
      if let c = rep.colorAt(x: pt.x, y: pt.y)?.usingColorSpace(.sRGB) {
        let lum = 0.2126 * Double(c.redComponent) + 0.7152 * Double(c.greenComponent) + 0.0722 * Double(c.blueComponent)
        sum += lum
        count += 1
      }
    }
    return count > 0 ? (sum / count) : -1
  }

  func runDevUILightDarkCaptures(window: NSWindow) async {
    let outDir = "/tmp/nitro-macos-proof/dev-ui"
    try? FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)

    let savedAppearance = NSApp.appearance
    var stats: [String] = []
    var allOk = true

    let modes: [(name: String, appearance: NSAppearance.Name, isDark: Bool)] = [
      ("light", .aqua, false),
      ("dark", .darkAqua, true),
    ]

    for mode in modes {
      let appearance = NSAppearance(named: mode.appearance)
      NSApp.appearance = appearance
      window.appearance = appearance
      await sleepMs(40)

      let panels: [(label: String, show: () -> NSWindow?, hide: () -> Void)] = [
        (
          "launcher",
          { NitroDevUIPreview.showLauncher(errorMessage: "Could not connect to http://localhost:8081: Connection refused.", url: "http://localhost:8081") },
          { NitroDevUIPreview.hideLauncher() }
        ),
        (
          "devmenu",
          { NitroDevUIPreview.showDevMenu(connected: true) },
          { NitroDevUIPreview.hideDevMenu() }
        ),
        (
          "toast",
          { NitroDevUIPreview.showToast(message: "Disconnected from dev server", symbol: "wifi.slash") },
          { NitroDevUIPreview.hideToast() }
        ),
        (
          "loading",
          { NitroDevUIPreview.showLoadingOverlay(refreshing: false) },
          { NitroDevUIPreview.hideLoadingOverlay() }
        ),
      ]

      for panel in panels {
        guard let panelWindow = panel.show(), let panelView = panelWindow.contentView else {
          allOk = false
          stats.append("\(panel.label)-\(mode.name)=missing")
          panel.hide()
          continue
        }
        panelWindow.appearance = appearance
        panelView.appearance = appearance
        panelView.layoutSubtreeIfNeeded()
        panelWindow.displayIfNeeded()
        await sleepMs(40)

        let path = "\(outDir)/\(panel.label)-\(mode.name).png"
        captureScreenshot(of: panelView, to: path)
        let lum = sampleBackgroundLuminance(of: panelView)
        let lumOk = mode.isDark ? (lum >= 0 && lum < 0.35) : (lum > 0.65)
        if !lumOk {
          allOk = false
        }
        stats.append(String(format: "%@-%@=%.2f(%@)", panel.label, mode.name, lum, lumOk ? "ok" : "BAD"))
        panel.hide()
        await sleepMs(30)
      }
    }

    NSApp.appearance = savedAppearance
    window.appearance = savedAppearance

    record(
      "devUI.lightAndDarkSurfaces",
      passed: allOk,
      detail: stats.joined(separator: " ")
    )
  }
  #endif
}
