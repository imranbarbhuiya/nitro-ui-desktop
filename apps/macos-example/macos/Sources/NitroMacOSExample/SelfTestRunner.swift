import AppKit
import CoreGraphics
import CoreVideo
import Darwin
import Foundation
import Metal
import NitroDesktop
import NitroUINavigation
@_spi(Testing) import NitroUIRenderer
import NitroUIRuntime
import QuartzCore

struct DisplaySleepState {
  let mainDisplayAsleep: Bool
  let mainDisplayInactive: Bool
  let screenLocked: Bool

  var isDisplayAsleepOrLocked: Bool {
    mainDisplayAsleep || mainDisplayInactive || screenLocked
  }

  var description: String {
    var parts: [String] = []
    if mainDisplayAsleep { parts.append("CGDisplayIsAsleep=true") }
    if mainDisplayInactive { parts.append("CGDisplayIsActive=false") }
    if screenLocked { parts.append("CGSSessionScreenIsLocked=1") }
    return parts.isEmpty ? "awake" : parts.joined(separator: ",")
  }

  static func current() -> DisplaySleepState {
    let mainID = CGMainDisplayID()
    let asleep = CGDisplayIsAsleep(mainID) != 0
    let active = CGDisplayIsActive(mainID) != 0
    var locked = false
    if let dict = CGSessionCopyCurrentDictionary() as? [String: Any] {
      if let flag = dict["CGSSessionScreenIsLocked"] as? Bool {
        locked = flag
      } else if let num = dict["CGSSessionScreenIsLocked"] as? NSNumber {
        locked = num.intValue != 0
      }
    }
    return DisplaySleepState(
      mainDisplayAsleep: asleep,
      mainDisplayInactive: !active,
      screenLocked: locked
    )
  }
}

private struct JSCheckOutcome: Codable {
  let name: String
  let passed: Bool
  let detail: String
}

private struct SelfTestSummary: Codable {
  let passed: Bool
  let checksPassed: Int
  let checksFailed: Int
  let checksSkipped: Int
  let displayState: String
  let screenshots: [String]
  let skipped: [String]
  let failures: [String]
  let details: [String: String]
}

@MainActor
final class SelfTestRunner {
  unowned let delegate: ExampleAppDelegate
  private var failures: [String] = []
  private var skipped: [String] = []
  private var checksNotPassed: Set<String> = []
  private var details: [String: String] = [:]
  private var screenshots: [String] = []
  private var eventCounter: Int = 1
  private var observedUIErrors: [String] = []
  private var contextMenuObserved: Bool = false

  init(delegate: ExampleAppDelegate) {
    self.delegate = delegate
    UIErrorHandler.observer = { [weak self] error in
      self?.observedUIErrors.append(String(describing: error))
    }
  }

  func start() {
    Task { @MainActor in
      await self.runAll()
    }
  }

  func sleepMs(_ ms: UInt64) async {
    await withCheckedContinuation { continuation in
      DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(Int(ms))) {
        continuation.resume()
      }
    }
  }

  /// Polls until `probe` returns a value, every 25 ms for `attempts` tries: about two seconds unless a caller asks
  /// for longer. Use it instead of a fixed wait for anything the app does some time after a call, such as React
  /// rendering.
  func waitFor<T>(attempts: Int = 80, _ probe: () -> T?) async -> T? {
    for _ in 0 ..< attempts {
      if let value = probe() {
        return value
      }
      await sleepMs(25)
    }
    return nil
  }

  /// Polls like `waitFor` until `condition` holds, and returns whether it did.
  func waitUntil(attempts: Int = 80, _ condition: () -> Bool) async -> Bool {
    await waitFor(attempts: attempts) { condition() ? true : nil } ?? false
  }

  func record(_ name: String, passed: Bool, detail: String) {
    details[name] = detail
    if !passed {
      failures.append("\(name): \(detail)")
      checksNotPassed.insert(name)
    }
  }

  func recordSkipped(_ name: String, reason: String = "display asleep", detail: String) {
    let message = "skipped: \(reason) (\(detail))"
    details[name] = message
    skipped.append("\(name): \(message)")
    checksNotPassed.insert(name)
  }

  private func runAll() async {
    if ProcessInfo.processInfo.environment["NITRO_MACOS_SHADOW_BENCH"] == "1" {
      await runShadowResizeBenchmark()
      finish()
      return
    }
    if ProcessInfo.processInfo.environment["NITRO_MACOS_LIST_BENCH"] == "1" {
      await runList100kBenchmark()
      finish()
      return
    }
    if let quitMode = ProcessInfo.processInfo.environment["NITRO_MACOS_QUIT_TEST"], !quitMode.isEmpty {
      await runQuitAndClosePolicyTest(mode: quitMode)
      return
    }

    await runGalleryChecks()

    // 9. Runtime reload & weak-ref leak verification (#7) — run after window/contentView locals are out of scope.
    await runReloadLifecycleCheck()
    await runDesktopApiFixChecks()

    finish()
  }

  private func runGalleryChecks() async {
    guard let window = delegate.window, let contentView = window.contentView else {
      fputs("SELF_TEST_ERROR: Missing main window or contentView\n", stderr)
      exit(1)
    }

    // Wait for async programmatic checks (ImageLoader, modal transitions, mid-animation sampling) to finish.
    for _ in 0 ..< 200 {
      if findText(in: contentView, prefix: "NITRO_CHECKS:") != nil {
        break
      }
      await sleepMs(50)
    }

    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()

    // 1. Parse and verify JS programmatic checks (Part A #1, #2, #3, #4, #6, #9, #10 + Part B Image/Fonts/Animator).
    if let checksText = findText(in: contentView, prefix: "NITRO_CHECKS:") {
      let jsonString = String(checksText.dropFirst("NITRO_CHECKS:".count))
      do {
        guard let data = jsonString.data(using: .utf8) else {
          throw NSError(domain: "SelfTest", code: 1, userInfo: [NSLocalizedDescriptionKey: "Invalid UTF-8"])
        }
        let decoded = try JSONDecoder().decode([JSCheckOutcome].self, from: data)
        for item in decoded {
          record(item.name, passed: item.passed, detail: item.detail)
        }
      } catch {
        record("jsChecks.decode", passed: false, detail: "Failed to decode NITRO_CHECKS: \(error)")
      }
    } else {
      record("jsChecks.present", passed: false, detail: "Timed out waiting for NITRO_CHECKS")
    }

    // Verify UIErrorHandler received the thrown animation callback error (matching iOS)
    // and no stale active animations were left behind after pause/resume/completion.
    let sawAnimError = observedUIErrors.contains { $0.contains("NITRO_ANIM_TEST_ERROR") }
    record(
      "partA2.callbackErrorReportedToUIErrorHandler",
      passed: sawAnimError,
      detail: "observed=\(observedUIErrors)"
    )
    let remainingActiveAnims = NitroAnimationDiagnostics.activeAnimationCount
    record(
      "partA2.noStaleActiveEntriesAfterPauseResume",
      passed: remainingActiveAnims == 0,
      detail: "activeAnimationCount=\(remainingActiveAnims)"
    )

    // 2. Counter screen: real NSEvent click, resize, close/reopen, implicit layer animation check (#8).
    await runCounterChecks(window: window, contentView: contentView)

    // 3. Transforms & Text screen + Dark Appearance (#1 hit testing, #4 Text gestures, #9 Label dark mode).
    await runTransformsAndTextChecks(window: window, contentView: contentView)

    // 4. ScrollView screen (vertical, nested horizontal, wheel forwarding).
    await runScrollViewChecks(window: window, contentView: contentView)

    // 5. TextInput screen (single/multiline, filter, IME marked text + controlled setText, Edit menu, Tab order, Undo).
    await runTextInputChecks(window: window, contentView: contentView)
    await runNativeLayoutRequestChecks(window: window, contentView: contentView)

    // 6. Images & Fonts screen.
    await runImagesAndFontsChecks(window: window, contentView: contentView)

    // 7. Visuals & Animations screen (BoxShadows, MaskedView, Animator curve/spring/interruption).
    await runVisualsAndAnimationsChecks(window: window, contentView: contentView)

    // The entry imports `checks/earlyGlobals` ahead of nitro-ui-runtime; the runtime's globals must be there by then.
    let earlyGlobals = evalJS("String(globalThis.__nitroEarlyGlobals)") ?? "<no value>"
    record(
      "runtime.globalsBeforeFirstImport",
      passed: earlyGlobals == "object,function,function",
      detail: "console,setTimeout,fetch=\(earlyGlobals)"
    )

    // 8. Gestures & Keys screen (Tap edge cases, Pan, LongPress, ViewController.addOnKeyPressedListener).
    await runGesturesAndKeysChecks(window: window, contentView: contentView)

    // 9. Part B: Native macOS Accessibility checks + nitro-ui-desktop APIs + 4 Desktop gallery screens + 20-window leak check.
    await runAccessibilityChecks(window: window, contentView: contentView)
    await runAccessibilityClientChecks(window: window, contentView: contentView)
    await runListChecks(window: window, contentView: contentView)
    await runListFixChecks(window: window, contentView: contentView)
    await runGlassChecks(window: window, contentView: contentView)
    await runDesktopPartBChecks(window: window, contentView: contentView)
    await runDesktopPointerDndAndGalleryChecks(window: window, contentView: contentView)
    await runDesktop20WindowLeakCheck()
    await runNativeControlsChecks(window: window, contentView: contentView)
    await runNavigationSplitChecks(window: window, contentView: contentView)
    await runParityChecks(window: window, contentView: contentView)
    await runAppearanceReadabilityChecks(window: window, contentView: contentView)
    await runViewFixesChecks(window: window, contentView: contentView)
    await runGestureRelationChecks(window: window, contentView: contentView)
    await runAppStateChecks(window: window)
    runWidgetChecks()
    await runImageFixesChecks(window: window, contentView: contentView)
    await runNetworkingFixesChecks()
    #if DEBUG
      await runDevUILightDarkCaptures(window: window)
    #endif
    await runNavigationFixChecks(window: window, contentView: contentView)
  }

  // MARK: - Part A.3: Shadow Resize Benchmark (100 shadowed views)

  private func runShadowResizeBenchmark() async {
    guard let window = delegate.window, let contentView = window.contentView else {
      record("partA3.shadowBench", passed: false, detail: "Missing window")
      return
    }

    // Create a clean host view containing 100 shadowed Nitro container views via JS so
    // the exact production NativeContainerView + NativeBoxShadow code runs during live resize.
    let container = NSView(frame: contentView.bounds)
    container.wantsLayer = true
    container.autoresizingMask = [.width, .height]

    guard let runtime = delegate.activeRuntime else {
      record("partA3.shadowBench", passed: false, detail: "Missing runtime")
      return
    }
    _ = runtime // keep runtime alive

    // Mount 100 opaque outset-shadowed cards directly inside the gallery via JS hook or on Visuals tab.
    // To measure exact production NativeContainerView + NativeBoxShadow resize cost, create 100 views
    // via a temporary JS snippet evaluated on the existing runtime.
    let benchScript = """
    (function() {
      const { Application } = globalThis.__nitroBenchDeps || {};
      return typeof Application;
    })();
    """
    _ = benchScript
    // Wait until NITRO_CHECKS finishes so JS host context is ready.
    for _ in 0 ..< 200 {
      if findText(in: contentView, prefix: "NITRO_CHECKS:") != nil {
        break
      }
      await sleepMs(50)
    }

    // Switch to Visuals tab where the 100-view shadow bench toggle lives, or evaluate directly via window resize on 100 views.
    if let benchURL = createShadowBenchScriptURL() {
      do {
        _ = try runtime.runJavaScript(fromFileURL: benchURL, sourceURL: benchURL)
      } catch {
        record("partA3.shadowBench.setup", passed: false, detail: "Setup failed: \(error)")
        return
      }
      try? FileManager.default.removeItem(at: benchURL)
    }

    await sleepMs(100)
    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()

    // Count shadow layers using GPU shadowPath vs rasterized bitmap contents.
    let allLayers = collectLayers(contentView.layer)
    let shadowPathLayers = allLayers.filter { $0.shadowPath != nil && $0.contents == nil }.count
    let rasterShadowLayers = allLayers.filter { $0.zPosition == -1 && $0.contents != nil }.count

    // Perform 30 live window resize steps (620x480 -> 910x625) forcing layout + display each frame.
    let steps = 30
    let start = CACurrentMediaTime()
    for i in 0 ..< steps {
      let w = CGFloat(620 + i * 10)
      let h = CGFloat(480 + i * 5)
      window.setContentSize(NSSize(width: w, height: h))
      contentView.layoutSubtreeIfNeeded()
      window.displayIfNeeded()
    }
    let elapsedMs = (CACurrentMediaTime() - start) * 1000.0
    let avgMs = elapsedMs / Double(steps)

    record(
      "partA3.shadowResize100Views",
      passed: shadowPathLayers >= 100 && rasterShadowLayers == 0 && avgMs < 12.0,
      detail: String(
        format: "steps=%d totalMs=%.2f avgMs=%.2f shadowPathLayers=%d rasterShadowLayers=%d",
        steps,
        elapsedMs,
        avgMs,
        shadowPathLayers,
        rasterShadowLayers
      )
    )
  }

  private func createShadowBenchScriptURL() -> URL? {
    let script = """
    (function() {
      const bench = globalThis.__nitroMountShadowBench;
      if (typeof bench !== 'function') {
        throw new Error('Missing globalThis.__nitroMountShadowBench');
      }
      bench(100);
      return 'ok';
    })();
    """
    let url = FileManager.default.temporaryDirectory.appendingPathComponent("nitro-shadow-bench-\(UUID().uuidString).js")
    do {
      try script.write(to: url, atomically: true, encoding: .utf8)
      return url
    } catch {
      return nil
    }
  }

  // MARK: - ListView Checks & 100k DisplayLink Benchmark

  private func runQuitAndClosePolicyTest(mode: String) async {
    guard let window = delegate.window, let contentView = window.contentView else {
      fputs("QUIT_TEST_ERROR: missing main window\n", stderr)
      exit(1)
    }
    for _ in 0 ..< 200 {
      if findText(in: contentView, prefix: "NITRO_CHECKS:") != nil {
        break
      }
      await sleepMs(50)
    }

    let openSecondary = evalJS("globalThis.__nitroDesktopBridge.openQuitTestWindows(3)") ?? "0"
    await sleepMs(120)
    let visibleCount = NSApp.windows.filter { $0.isVisible }.count
    print("QUIT_TEST[\(mode)]: opened secondary=\(openSecondary) visibleWindows=\(visibleCount)")
    fflush(stdout)

    switch mode {
    case "cmdq":
      // Exercise the exact App menu Cmd+Q key equivalent with 4 windows open.
      let ts = ProcessInfo.processInfo.systemUptime
      if let cmdQ = NSEvent.keyEvent(
        with: .keyDown,
        location: .zero,
        modifierFlags: [.command],
        timestamp: ts,
        windowNumber: window.windowNumber,
        context: nil,
        characters: "q",
        charactersIgnoringModifiers: "q",
        isARepeat: false,
        keyCode: 12
      ) {
        let handled = NSApp.mainMenu?.performKeyEquivalent(with: cmdQ) ?? false
        print("QUIT_TEST[cmdq]: mainMenu.performKeyEquivalent=\(handled)")
        fflush(stdout)
      }
      // If AppKit did not terminate within 1.5s, fail loudly.
      await sleepMs(1500)
      fputs("QUIT_TEST_FAIL[cmdq]: process did not terminate after Cmd+Q\n", stderr)
      exit(2)

    case "dock":
      // Exercise Dock Quit (`NSApp.terminate(nil)`) with 4 windows open.
      print("QUIT_TEST[dock]: calling NSApp.terminate(nil)")
      fflush(stdout)
      NSApp.terminate(nil)
      await sleepMs(1500)
      fputs("QUIT_TEST_FAIL[dock]: process did not terminate after Dock quit\n", stderr)
      exit(2)

    case "close_quit":
      _ = evalJS("globalThis.__nitroDesktopBridge.setLastWindowClosePolicyForTest('quit')")
      await sleepMs(60)
      // Close main window first, then remaining secondary windows; AppKit should auto-terminate after the last closes.
      window.close()
      await sleepMs(100)
      let remaining = NSApp.windows.filter { $0.isVisible }
      print("QUIT_TEST[close_quit]: after main close, remainingVisible=\(remaining.count)")
      fflush(stdout)
      for win in remaining {
        win.close()
        await sleepMs(80)
      }
      await sleepMs(1500)
      fputs("QUIT_TEST_FAIL[close_quit]: process did not terminate after last window closed under policy=quit\n", stderr)
      exit(2)

    case "close_keep":
      _ = evalJS("globalThis.__nitroDesktopBridge.setLastWindowClosePolicyForTest('keepRunning')")
      await sleepMs(60)
      for win in NSApp.windows where win.isVisible {
        win.close()
        await sleepMs(60)
      }
      await sleepMs(450)
      let visibleAfterAllClosed = NSApp.windows.filter { $0.isVisible }.count
      _ = delegate.applicationShouldHandleReopen(NSApp, hasVisibleWindows: false)
      await sleepMs(100)
      let reopenedVisible = delegate.window?.isVisible ?? false
      print("QUIT_TEST[close_keep]: stayedAlive=true visibleAfterClose=\(visibleAfterAllClosed) reopenedVisible=\(reopenedVisible)")
      fflush(stdout)
      if visibleAfterAllClosed == 0 && reopenedVisible {
        NSApp.terminate(nil)
      } else {
        exit(3)
      }

    default:
      fputs("QUIT_TEST_ERROR: unknown mode '\(mode)'\n", stderr)
      exit(1)
    }
  }

  private func currentPhysFootprintMB() -> Double {
    var info = task_vm_info_data_t()
    var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
    let result = withUnsafeMutablePointer(to: &info) { ptr in
      ptr.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { intPtr in
        task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), intPtr, &count)
      }
    }
    guard result == KERN_SUCCESS else { return -1 }
    return Double(info.phys_footprint) / (1024.0 * 1024.0)
  }

  private func percentile(_ sorted: [Double], p: Double) -> Double {
    guard !sorted.isEmpty else { return 0 }
    let idx = min(sorted.count - 1, max(0, Int((Double(sorted.count - 1) * p).rounded())))
    return sorted[idx]
  }

  private func runList100kBenchmark() async {
    guard let window = delegate.window, let contentView = window.contentView else {
      record("listBench.setup", passed: false, detail: "Missing window")
      return
    }

    for _ in 0 ..< 200 {
      if findText(in: contentView, prefix: "NITRO_CHECKS:") != nil {
        break
      }
      await sleepMs(50)
    }

    window.setContentSize(NSSize(width: 900, height: 640))
    await sleepMs(100)
    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()

    let memBeforeMB = currentPhysFootprintMB()
    let mountStart = CACurrentMediaTime()
    _ = evalJS("globalThis.__nitroMountListBench(100000); 'ok'")

    var mountedMetrics: NitroListMetrics?
    for _ in 0 ..< 400 {
      contentView.layoutSubtreeIfNeeded()
      window.displayIfNeeded()
      if let metrics = NitroListDiagnostics.inspect(in: contentView).first,
         metrics.totalItemCount == 100_000,
         metrics.activeCellCount > 0 {
        mountedMetrics = metrics
        break
      }
      await sleepMs(5)
    }
    let mountMs = (CACurrentMediaTime() - mountStart) * 1000.0
    let memAfterMountMB = currentPhysFootprintMB()

    guard let initialMetrics = mountedMetrics else {
      record("listBench.mount100k", passed: false, detail: "Timed out waiting for 100k list mount")
      return
    }

    // Drive a fast programmatic scroll across the full 100,000-row range on a CVDisplayLink.
    var displayLink: CVDisplayLink?
    CVDisplayLinkCreateWithActiveCGDisplays(&displayLink)
    var refreshHz = Double(window.screen?.maximumFramesPerSecond ?? NSScreen.main?.maximumFramesPerSecond ?? 60)
    if let link = displayLink {
      let period = CVDisplayLinkGetNominalOutputVideoRefreshPeriod(link)
      if (period.flags & Int32(CVTimeFlags.isIndefinite.rawValue)) == 0 && period.timeValue > 0 {
        refreshHz = Double(period.timeScale) / Double(period.timeValue)
      }
    }
    let targetFrameMs = 1000.0 / max(1.0, refreshHz)

    final class DisplayLinkScrollState {
      let totalSteps: Int
      var currentStep: Int = 0
      var lastTickTime: Double = 0
      var workTimesMs: [Double] = []
      var intervalTimesMs: [Double] = []
      var maxActiveCells: Int = 0
      var maxPooledCells: Int = 0
      var maxLiveCells: Int = 0
      var blankFrames: Int = 0
      var pendingMainWork = false
      var finished = false
      var onDone: (() -> Void)?
      weak var window: NSWindow?
      weak var contentView: NSView?

      init(totalSteps: Int, window: NSWindow, contentView: NSView) {
        self.totalSteps = totalSteps
        self.window = window
        self.contentView = contentView
      }
    }

    let totalSteps = 180
    let state = DisplayLinkScrollState(totalSteps: totalSteps, window: window, contentView: contentView)
    var retainedUserInfo: UnsafeMutableRawPointer?

    await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
      state.onDone = {
        continuation.resume()
      }
      guard let link = displayLink else {
        continuation.resume()
        return
      }
      let userInfo = Unmanaged.passRetained(state).toOpaque()
      retainedUserInfo = userInfo
      CVDisplayLinkSetOutputCallback(link, { _, _, _, _, _, context in
        guard let context else { return kCVReturnSuccess }
        let box = Unmanaged<DisplayLinkScrollState>.fromOpaque(context).takeUnretainedValue()
        DispatchQueue.main.async {
          guard !box.finished else { return }
          if box.pendingMainWork { return }
          box.pendingMainWork = true
          defer { box.pendingMainWork = false }

          guard let win = box.window, let cv = box.contentView else {
            box.finished = true
            box.onDone?()
            return
          }

          let now = CACurrentMediaTime()
          if box.lastTickTime > 0 {
            box.intervalTimesMs.append((now - box.lastTickTime) * 1000.0)
          }
          box.lastTickTime = now

          let step = box.currentStep
          let progress = Double(step) / Double(max(1, box.totalSteps - 1))
          let beforeWork = CACurrentMediaTime()
          let currentMaxY = NitroListDiagnostics.inspect(in: cv).first?.maxScrollOffset.y ?? 0
          let targetY = CGFloat(progress) * currentMaxY
          NitroListDiagnostics.scrollList(at: 0, in: cv, to: CGPoint(x: 0, y: targetY))
          cv.layoutSubtreeIfNeeded()
          win.displayIfNeeded()
          let workMs = (CACurrentMediaTime() - beforeWork) * 1000.0
          box.workTimesMs.append(workMs)

          if let metrics = NitroListDiagnostics.inspect(in: cv).first {
            box.maxActiveCells = max(box.maxActiveCells, metrics.activeCellCount)
            box.maxPooledCells = max(box.maxPooledCells, metrics.pooledCellCount)
            box.maxLiveCells = max(box.maxLiveCells, metrics.liveCellCount)
            if metrics.blankVisibleRowCount > 0 {
              box.blankFrames += 1
            }
          }

          box.currentStep += 1
          if box.currentStep >= box.totalSteps {
            box.finished = true
            box.onDone?()
          }
        }
        return kCVReturnSuccess
      }, userInfo)
      CVDisplayLinkStart(link)
    }

    if let link = displayLink {
      CVDisplayLinkStop(link)
    }
    if let retainedUserInfo {
      Unmanaged<DisplayLinkScrollState>.fromOpaque(retainedUserInfo).release()
    }
    let memAfterScrollMB = currentPhysFootprintMB()
    let finalMetrics = NitroListDiagnostics.inspect(in: contentView).first

    let sortedWork = state.workTimesMs.sorted()
    let sortedIntervals = state.intervalTimesMs.sorted()
    let droppedByInterval = state.intervalTimesMs.filter { $0 > targetFrameMs * 1.5 }.count
    let droppedByWork = state.workTimesMs.filter { $0 > targetFrameMs }.count

    let summary = String(
      format: "rows=%d mountMs=%.2f refreshHz=%.1f targetFrameMs=%.2f steps=%d workMs(p50=%.2f p95=%.2f p99=%.2f max=%.2f) intervalMs(p50=%.2f p95=%.2f p99=%.2f max=%.2f) droppedInterval=%d droppedWork=%d activeMax=%d pooledMax=%d liveMax=%d blankFrames=%d memBeforeMB=%.2f memAfterMountMB=%.2f memAfterScrollMB=%.2f finalOffsetY=%.1f maxOffsetY=%.1f",
      initialMetrics.totalItemCount,
      mountMs,
      refreshHz,
      targetFrameMs,
      state.workTimesMs.count,
      percentile(sortedWork, p: 0.50),
      percentile(sortedWork, p: 0.95),
      percentile(sortedWork, p: 0.99),
      sortedWork.last ?? 0,
      percentile(sortedIntervals, p: 0.50),
      percentile(sortedIntervals, p: 0.95),
      percentile(sortedIntervals, p: 0.99),
      sortedIntervals.last ?? 0,
      droppedByInterval,
      droppedByWork,
      state.maxActiveCells,
      state.maxPooledCells,
      state.maxLiveCells,
      state.blankFrames,
      memBeforeMB,
      memAfterMountMB,
      memAfterScrollMB,
      Double(finalMetrics?.scrollOffset.y ?? 0),
      Double(finalMetrics?.maxScrollOffset.y ?? 0)
    )
    print("LIST_100K_BENCH: \(summary)")
    record(
      "listBench.100k",
      passed: initialMetrics.totalItemCount == 100_000 && state.blankFrames == 0 && state.maxLiveCells < 60,
      detail: summary
    )
  }

  private func runListChecks(window: NSWindow, contentView: NSView) async {
    guard let listTab = findViewContainingText(in: contentView, exact: "Tab:List") else {
      record("list.tabLookup", passed: false, detail: "Could not locate Tab:List")
      return
    }
    sendClick(in: window, view: listTab)
    await sleepMs(180)
    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()

    let metricsList = NitroListDiagnostics.inspect(in: contentView)
    let verticalInitial = metricsList.first
    let horizontalInitial = metricsList.count > 1 ? metricsList[1] : nil
    record(
      "list.mountAndRecycling",
      passed: (verticalInitial?.totalItemCount ?? 0) == 60
        && (verticalInitial?.liveCellCount ?? 999) > 0
        && (verticalInitial?.liveCellCount ?? 999) < 35
        && (verticalInitial?.blankVisibleRowCount ?? 1) == 0
        && (horizontalInitial?.isHorizontal ?? false)
        && (horizontalInitial?.totalItemCount ?? 0) == 40,
      detail: "vCount=\(verticalInitial?.totalItemCount ?? -1) vLive=\(verticalInitial?.liveCellCount ?? -1) vBlank=\(verticalInitial?.blankVisibleRowCount ?? -1) hCount=\(horizontalInitial?.totalItemCount ?? -1) hHoriz=\(horizontalInitial?.isHorizontal ?? false)"
    )

    // Scroll vertically via real wheel events and confirm recycling keeps liveCellCount bounded.
    let listScrollViews = allSubviews(in: contentView).compactMap { $0 as? NSScrollView }
    if let mainListScroll = listScrollViews.first {
      let center = mainListScroll.convert(NSPoint(x: mainListScroll.bounds.midX, y: mainListScroll.bounds.midY), to: nil)
      for _ in 0 ..< 8 {
        sendScrollWheel(in: window, at: center, deltaX: 0, deltaY: -120)
        await sleepMs(15)
      }
      await sleepMs(60)
      contentView.layoutSubtreeIfNeeded()
      window.displayIfNeeded()
      let afterScroll = NitroListDiagnostics.inspect(in: contentView).first
      let wheelMoved = (afterScroll?.scrollOffset.y ?? 0) > 100
      let wheelDetail = "offsetY=\(afterScroll?.scrollOffset.y ?? -1) live=\(afterScroll?.liveCellCount ?? -1) active=\(afterScroll?.activeCellCount ?? -1) pooled=\(afterScroll?.pooledCellCount ?? -1) blank=\(afterScroll?.blankVisibleRowCount ?? -1)"
      let sleepState = DisplaySleepState.current()
      if !wheelMoved && sleepState.isDisplayAsleepOrLocked {
        recordSkipped("list.wheelScrollAndRecycle", detail: "\(sleepState.description); \(wheelDetail)")
      } else {
        record(
          "list.wheelScrollAndRecycle",
          passed: wheelMoved
            && (afterScroll?.liveCellCount ?? 999) < 40
            && (afterScroll?.blankVisibleRowCount ?? 1) == 0,
          detail: wheelDetail
        )
      }
    }

    // Anchor item alignment + clear on user scroll.
    _ = evalJS("globalThis.__nitroListBridge.setAnchor('card', 'r-30', 0.5); 'ok'")
    await sleepMs(120)
    contentView.layoutSubtreeIfNeeded()
    let anchored = NitroListDiagnostics.inspect(in: contentView).first
    let anchoredRange = anchored?.visibleRange
    let anchorCentered = anchoredRange?.contains(30) == true
    record(
      "list.anchorAlignment",
      passed: anchorCentered && (anchored?.scrollOffset.y ?? 0) > 200,
      detail: "offsetY=\(anchored?.scrollOffset.y ?? -1) visibleRange=\(String(describing: anchoredRange))"
    )
    // The rows at the target must show the target's content, not what the recycled cells held before.
    let anchoredRowText = findVisibleText(in: contentView, containing: "Row 30")
    record(
      "list.anchorRowContent",
      passed: anchoredRowText != nil,
      detail: "row30=\(anchoredRowText ?? "missing") visibleRange=\(String(describing: anchoredRange))"
    )
    _ = evalJS("globalThis.__nitroListBridge.setAnchor(undefined, undefined); 'ok'")

    // Animated snapshot mutations: insert, update, move, remove.
    NitroListDiagnostics.scrollList(at: 0, in: contentView, to: .zero)
    await sleepMs(50)
    _ = evalJS("globalThis.__nitroListBridge.insertFirst(); 'ok'")
    await sleepMs(280)
    let afterInsertCount = Int(evalJS("String(globalThis.__nitroListBridge.getItemCount())") ?? "0") ?? 0
    let afterInsertKey = evalJS("globalThis.__nitroListBridge.getFirstKey()") ?? ""
    _ = evalJS("globalThis.__nitroListBridge.updateFirst(); 'ok'")
    await sleepMs(280)
    let sawUpdatedText = findText(in: contentView, prefix: "Inserted 1 [Updated]") != nil
    _ = evalJS("globalThis.__nitroListBridge.moveFirstToThird(); 'ok'")
    await sleepMs(280)
    let afterMoveKey = evalJS("globalThis.__nitroListBridge.getFirstKey()") ?? ""
    _ = evalJS("globalThis.__nitroListBridge.removeFirst(); 'ok'")
    await sleepMs(280)
    let afterRemoveCount = Int(evalJS("String(globalThis.__nitroListBridge.getItemCount())") ?? "0") ?? 0
    record(
      "list.animatedSnapshotMutations",
      passed: afterInsertCount == 61 && afterInsertKey == "ins-1" && sawUpdatedText && afterMoveKey != "ins-1" && afterRemoveCount == 60,
      detail: "insertCount=\(afterInsertCount) insertKey=\(afterInsertKey) sawUpdated=\(sawUpdatedText) afterMoveKey=\(afterMoveKey) removeCount=\(afterRemoveCount)"
    )

    // Refresh control visual indicator toggle.
    _ = evalJS("globalThis.__nitroListBridge.setRefreshing(true); 'ok'")
    await sleepMs(80)
    let refreshingOn = NitroListDiagnostics.inspect(in: contentView).first?.isRefreshing == true
    _ = evalJS("globalThis.__nitroListBridge.setRefreshing(false); 'ok'")
    await sleepMs(80)
    let refreshingOff = NitroListDiagnostics.inspect(in: contentView).first?.isRefreshing == false
    record(
      "list.refreshControlIndicator",
      passed: refreshingOn && refreshingOff,
      detail: "on=\(refreshingOn) off=\(refreshingOff)"
    )

    // Horizontal list scrolling + nested outer scroll forwarding.
    if listScrollViews.count >= 3 {
      let outerScroll = listScrollViews[1]
      let horizListScroll = listScrollViews[2]
      let hCenter = horizListScroll.convert(NSPoint(x: horizListScroll.bounds.midX, y: horizListScroll.bounds.midY), to: nil)
      for _ in 0 ..< 4 {
        sendScrollWheel(in: window, at: hCenter, deltaX: -120, deltaY: 0)
        await sleepMs(15)
      }
      await sleepMs(40)
      let horizOffsetX = NitroListDiagnostics.inspect(in: contentView).last?.scrollOffset.x ?? 0
      let outerBeforeY = outerScroll.contentView.bounds.origin.y
      for _ in 0 ..< 4 {
        sendScrollWheel(in: window, at: hCenter, deltaX: 0, deltaY: -80)
        await sleepMs(15)
      }
      await sleepMs(40)
      let outerAfterY = outerScroll.contentView.bounds.origin.y
      let horizWheelPassed = horizOffsetX > 40 && outerAfterY > outerBeforeY
      let horizDetail = "horizOffsetX=\(horizOffsetX) outerY \(outerBeforeY)->\(outerAfterY)"
      let sleepState = DisplaySleepState.current()
      if !horizWheelPassed && sleepState.isDisplayAsleepOrLocked {
        recordSkipped("list.horizontalAndNestedScroll", detail: "\(sleepState.description); \(horizDetail)")
      } else {
        record(
          "list.horizontalAndNestedScroll",
          passed: horizWheelPassed,
          detail: horizDetail
        )
      }
    }

    await runTrackpadNestedListChecks(window: window, contentView: contentView)

    // Live window resize re-layout with no blank visible rows.
    window.setContentSize(NSSize(width: 960, height: 620))
    await sleepMs(100)
    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()
    let afterResize = NitroListDiagnostics.inspect(in: contentView).first
    window.setContentSize(NSSize(width: 760, height: 560))
    await sleepMs(80)
    record(
      "list.liveResize",
      passed: (afterResize?.blankVisibleRowCount ?? 1) == 0 && (afterResize?.viewportSize.width ?? 0) > 850,
      detail: "viewportW=\(afterResize?.viewportSize.width ?? -1) blank=\(afterResize?.blankVisibleRowCount ?? -1)"
    )

    captureScreenshot(of: contentView, to: "/tmp/nitro-macos-list.png")
  }

  private func runGlassChecks(window: NSWindow, contentView: NSView) async {
    guard let glassTab = findViewContainingText(in: contentView, exact: "Tab:Glass") else {
      record("glass.tabLookup", passed: false, detail: "Could not locate Tab:Glass")
      return
    }
    sendClick(in: window, view: glassTab)
    await sleepMs(160)
    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()

    let isSupportedJS = evalJS("String(globalThis.__nitroGlassBridge.isSupported())") == "true"
    let expectedSupported: Bool
    if #available(macOS 26.0, *) {
      expectedSupported = true
    } else {
      expectedSupported = false
    }

    var nativeGlassCount = 0
    var nativeContainerCount = 0
    var containerSpacing: CGFloat = -1
    var firstStyleIsRegular = false
    var firstCornerRadius: CGFloat = -1
    var firstHasTint = false
    var firstInteractive27: Bool?

    if #available(macOS 26.0, *) {
      let views = allSubviews(in: contentView)
      let containers = views.compactMap { $0 as? NSGlassEffectContainerView }
      let glasses = views.compactMap { $0 as? NSGlassEffectView }
      nativeContainerCount = containers.count
      nativeGlassCount = glasses.count
      if let container = containers.first {
        containerSpacing = container.spacing
      }
      if let first = glasses.first {
        firstStyleIsRegular = first.style == .regular
        firstCornerRadius = first.cornerRadius
        firstHasTint = first.tintColor != nil
        if #available(macOS 27.0, *) {
          firstInteractive27 = first.effectIsInteractive
        }
      }
    }

    let interactiveCheck: Bool
    if #available(macOS 27.0, *) {
      interactiveCheck = firstInteractive27 == true
    } else {
      interactiveCheck = true
    }

    record(
      "glass.nativeViewsAndProps",
      passed: isSupportedJS == expectedSupported
        && (!expectedSupported || (nativeContainerCount == 1 && nativeGlassCount == 2 && abs(containerSpacing - 28) < 0.5 && firstStyleIsRegular && abs(firstCornerRadius - 22) < 0.5 && firstHasTint && interactiveCheck)),
      detail: "supported=\(isSupportedJS) containers=\(nativeContainerCount) glasses=\(nativeGlassCount) spacing=\(containerSpacing) regular=\(firstStyleIsRegular) radius=\(firstCornerRadius) tint=\(firstHasTint) interactive27=\(String(describing: firstInteractive27))"
    )

    // Verify child inside NSGlassEffectView lays out with non-zero frame and receives real click events.
    if let childButton = findViewContainingText(in: contentView, exact: "Glass Child Button") {
      let childFrame = childButton.frame
      sendClick(in: window, view: childButton)
      await sleepMs(100)
      let taps = Int(evalJS("String(globalThis.__nitroGlassBridge.getChildTaps())") ?? "0") ?? 0
      record(
        "glass.childLayoutAndEvents",
        passed: childFrame.width > 40 && childFrame.height > 15 && taps == 1,
        detail: "frame=\(childFrame) taps=\(taps)"
      )
    } else {
      record("glass.childLayoutAndEvents", passed: false, detail: "Could not locate Glass Child Button")
    }

    // Mutate style -> clear, colorScheme -> dark, cornerRadius -> 14, spacing -> 40, interactive -> false.
    _ = evalJS("globalThis.__nitroGlassBridge.setEffect('clear'); globalThis.__nitroGlassBridge.setColorScheme('dark'); globalThis.__nitroGlassBridge.setCornerRadius(14); globalThis.__nitroGlassBridge.setSpacing(40); globalThis.__nitroGlassBridge.setInteractive(false); 'ok'")
    await sleepMs(100)
    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()

    var mutatedOk = true
    var mutatedDetail = "unsupported-os"
    if #available(macOS 26.0, *) {
      let views = allSubviews(in: contentView)
      let container = views.compactMap { $0 as? NSGlassEffectContainerView }.first
      let firstGlass = views.compactMap { $0 as? NSGlassEffectView }.first
      let styleClear = firstGlass?.style == .clear
      let radius14 = abs((firstGlass?.cornerRadius ?? -1) - 14) < 0.5
      let spacing40 = abs((container?.spacing ?? -1) - 40) < 0.5
      let isDark = firstGlass?.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
      var interOff = true
      if #available(macOS 27.0, *) {
        interOff = firstGlass?.effectIsInteractive == false
      }
      mutatedOk = styleClear && radius14 && spacing40 && isDark && interOff
      mutatedDetail = "clear=\(styleClear) radius14=\(radius14) spacing40=\(spacing40) dark=\(isDark) interOff=\(interOff)"
    }
    record("glass.mutations", passed: mutatedOk, detail: mutatedDetail)

    // effect = 'none' should remove the NSGlassEffectView while keeping child visible and clickable.
    _ = evalJS("globalThis.__nitroGlassBridge.setEffect('none'); 'ok'")
    await sleepMs(100)
    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()
    var glassCountWhenNone = 0
    if #available(macOS 26.0, *) {
      glassCountWhenNone = allSubviews(in: contentView).compactMap { $0 as? NSGlassEffectView }.count
    }
    if let childButton = findViewContainingText(in: contentView, exact: "Glass Child Button") {
      sendClick(in: window, view: childButton)
      await sleepMs(80)
    }
    let tapsAfterNone = Int(evalJS("String(globalThis.__nitroGlassBridge.getChildTaps())") ?? "0") ?? 0
    record(
      "glass.effectNonePreservesChild",
      passed: (!expectedSupported || glassCountWhenNone == 1) && tapsAfterNone == 2,
      detail: "remainingGlasses=\(glassCountWhenNone) taps=\(tapsAfterNone)"
    )

    // Restore regular glass for screenshot capture.
    _ = evalJS("globalThis.__nitroGlassBridge.setEffect('regular'); globalThis.__nitroGlassBridge.setColorScheme('system'); globalThis.__nitroGlassBridge.setCornerRadius(22); globalThis.__nitroGlassBridge.setInteractive(true); 'ok'")
    await sleepMs(100)
    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()
    await runGlassMergeChecks(window: window, contentView: contentView)
    captureScreenshot(of: contentView, to: "/tmp/nitro-macos-glass.png")
  }

  // MARK: - Section 2: Counter, Resize, Close/Reopen, Implicit Animations

  private func runCounterChecks(window: NSWindow, contentView: NSView) async {
    let counterBefore = findText(in: contentView, prefix: "Count: ") ?? "<missing>"
    record("counter.initial", passed: counterBefore == "Count: 0", detail: counterBefore)

    if let incrementView = findViewContainingText(in: contentView, exact: "Increment Counter") {
      sendClick(in: window, view: incrementView)
      await sleepMs(100)
    } else {
      record("counter.buttonLookup", passed: false, detail: "Could not locate Increment Counter button")
    }

    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()
    let counterAfterClick = findText(in: contentView, prefix: "Count: ") ?? "<missing>"
    record("counter.afterClick", passed: counterAfterClick == "Count: 1", detail: counterAfterClick)

    // Part A #8: Confirm direct property changes did not leave implicit Core Animation actions on layers.
    let animKeys = allSubviews(in: contentView).compactMap { view -> String? in
      guard let keys = view.layer?.animationKeys(), !keys.isEmpty else { return nil }
      return "\(type(of: view)):\(keys.joined(separator: ","))"
    }
    record(
      "partA.8.noImplicitLayerAnimations",
      passed: animKeys.isEmpty,
      detail: animKeys.isEmpty ? "0 active implicit animations" : "unexpected: \(animKeys.joined(separator: "; "))"
    )

    let primaryShot = ProcessInfo.processInfo.environment["NITRO_MACOS_SCREENSHOT_PATH"]
      ?? "/tmp/nitro-macos-counter.png"
    captureScreenshot(of: contentView, to: primaryShot)

    let buttonBeforeX = findViewContainingText(in: contentView, exact: "Increment Counter")
      .map { $0.convert(.zero, to: contentView).x } ?? 0
    window.setContentSize(NSSize(width: 900, height: 600))
    await sleepMs(120)
    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()
    let buttonAfterX = findViewContainingText(in: contentView, exact: "Increment Counter")
      .map { $0.convert(.zero, to: contentView).x } ?? 0
    record(
      "counter.resizeRelayout",
      passed: buttonAfterX > buttonBeforeX,
      detail: "buttonWindowX \(buttonBeforeX) -> \(buttonAfterX)"
    )
    window.setContentSize(NSSize(width: 760, height: 560))
    await sleepMs(100)

    window.close()
    let closed = !window.isVisible
    _ = delegate.applicationShouldHandleReopen(NSApp, hasVisibleWindows: false)
    let reopened = window.isVisible
    let counterAfterReopen = findText(in: contentView, prefix: "Count: ") ?? "<missing>"
    record(
      "counter.closeReopen",
      passed: closed && reopened && counterAfterReopen == "Count: 1",
      detail: "closed=\(closed), reopened=\(reopened), counter=\(counterAfterReopen)"
    )
  }

  // MARK: - Section 3: Transforms, Hit Testing, Text Gestures, Dark Mode

  private func runTransformsAndTextChecks(window: NSWindow, contentView: NSView) async {
    guard await clickTab("Tab:Transforms", in: window, contentView: contentView) else { return }

    // Shifted Tap button has translateX: 140.
    if let shiftedView = findViewContainingText(in: contentView, prefix: "Shifted Tap:") {
      // Click old untransformed center -> must NOT fire.
      let untransformedCenter = NSPoint(x: shiftedView.bounds.midX, y: shiftedView.bounds.midY)
      let oldWindowPoint = shiftedView.convert(untransformedCenter, to: nil)
      // The button gets its transform some time after it appears, and until then it is still at the old point.
      _ = await waitUntil {
        let hit = contentView.superview?.hitTest(oldWindowPoint) ?? contentView.hitTest(oldWindowPoint)
        return hit?.isDescendant(of: shiftedView) != true
      }
      sendClickAtWindowPoint(in: window, point: oldWindowPoint)
      // Nothing may happen, so give it time to.
      await sleepMs(80)
      let afterOldClick = findText(in: contentView, prefix: "Shifted Tap:") ?? "<missing>"

      // Click transformed visual center (+140 in X) -> MUST fire.
      let newWindowPoint = NSPoint(x: oldWindowPoint.x + 140, y: oldWindowPoint.y)
      sendClickAtWindowPoint(in: window, point: newWindowPoint)
      _ = await waitUntil { self.findText(in: contentView, prefix: "Shifted Tap:") == "Shifted Tap: 1" }
      let afterNewClick = findText(in: contentView, prefix: "Shifted Tap:") ?? "<missing>"

      record(
        "partA.1.transformedHitTest",
        passed: afterOldClick == "Shifted Tap: 0" && afterNewClick == "Shifted Tap: 1",
        detail: "afterOld=\(afterOldClick), afterTransformed=\(afterNewClick)"
      )
    } else {
      record("partA.1.transformedHitTest", passed: false, detail: "Could not locate Shifted Tap button")
    }

    // Text with gesture recognizer vs plain Text passthrough (#4).
    if let interactiveText = findTextView(in: contentView, prefix: "Interactive Text Taps:") {
      sendClick(in: window, view: interactiveText)
      _ = await waitUntil {
        self.findText(in: contentView, prefix: "Interactive Text Taps:") == "Interactive Text Taps: 1"
      }
      let afterTextClick = findText(in: contentView, prefix: "Interactive Text Taps:") ?? "<missing>"
      record("partA.4.textWithGestureRecognizer", passed: afterTextClick == "Interactive Text Taps: 1", detail: afterTextClick)
    } else {
      record("partA.4.textWithGestureRecognizer", passed: false, detail: "Could not locate Interactive Text label")
    }

    if let passthroughText = findTextView(in: contentView, prefix: "Plain Text Passthrough:") {
      sendClick(in: window, view: passthroughText)
      _ = await waitUntil {
        self.findText(in: contentView, prefix: "Plain Text Passthrough:") == "Plain Text Passthrough: 1"
      }
      let afterPass = findText(in: contentView, prefix: "Plain Text Passthrough:") ?? "<missing>"
      record("partA.4.plainTextPassthrough", passed: afterPass == "Plain Text Passthrough: 1", detail: afterPass)
    } else {
      record("partA.4.plainTextPassthrough", passed: false, detail: "Could not locate Plain Text Passthrough label")
    }

    // Verify Dark & Light Appearance toggling regardless of host initial appearance.
    if let toggleButton = findViewContainingText(in: contentView, exact: "Toggle Dark Mode") {
      let initiallyDark = NSApp.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
      let initialPath = initiallyDark ? "/tmp/nitro-macos-transforms-dark.png" : "/tmp/nitro-macos-transforms-light.png"
      let toggledPath = initiallyDark ? "/tmp/nitro-macos-transforms-light.png" : "/tmp/nitro-macos-transforms-dark.png"
      captureLayerScreenshot(of: contentView, to: initialPath)

      sendClick(in: window, view: toggleButton)
      await sleepMs(120)
      contentView.layoutSubtreeIfNeeded()
      window.displayIfNeeded()
      let toggledDark = NSApp.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
      let expectedLabel = toggledDark ? "(dark)" : "(light)"
      let heading = findText(in: contentView, prefix: "Transforms & Hit Testing") ?? "<missing>"
      record(
        "partA.9.darkAppearance",
        passed: toggledDark != initiallyDark && heading.contains(expectedLabel),
        detail: "initiallyDark=\(initiallyDark), toggledDark=\(toggledDark), heading=\(heading)"
      )
      captureLayerScreenshot(of: contentView, to: toggledPath)

      // Leave app in light appearance for consistent light-mode gallery screenshots.
      if toggledDark {
        sendClick(in: window, view: toggleButton)
        await sleepMs(100)
      }
    } else {
      record("partA.9.darkAppearance", passed: false, detail: "Could not locate Toggle Dark Mode button")
    }
  }

  // MARK: - Section 4: ScrollView

  private func runScrollViewChecks(window: NSWindow, contentView: NSView) async {
    guard await clickTab("Tab:Scroll", in: window, contentView: contentView) else { return }

    let scrollViews = allSubviews(in: contentView).compactMap { $0 as? NSScrollView }
    guard scrollViews.count >= 2 else {
      record("partB.scrollView.found", passed: false, detail: "Expected >=2 NSScrollViews, found \(scrollViews.count)")
      return
    }
    let outer = scrollViews[0]
    let inner = scrollViews[1]

    let outerY0 = outer.contentView.bounds.origin.y
    let innerX0 = inner.contentView.bounds.origin.x

    // 1. Horizontal wheel scroll on nested inner ScrollView (while still visible at top!).
    let innerCenter = inner.convert(NSPoint(x: inner.bounds.midX, y: inner.bounds.midY), to: nil)
    sendScrollWheel(in: window, at: innerCenter, deltaX: -90, deltaY: 0)
    await sleepMs(80)
    let innerX1 = inner.contentView.bounds.origin.x

    // Capture scroll screenshot while both the scrolled horizontal strip and vertical rows are visible.
    captureLayerScreenshot(of: contentView, to: "/tmp/nitro-macos-scroll.png")

    // 2. Vertical wheel scroll delivered at the inner horizontal-only ScrollView must forward to outer vertical ScrollView.
    sendScrollWheel(in: window, at: innerCenter, deltaX: 0, deltaY: -60)
    await sleepMs(80)
    let outerY1 = outer.contentView.bounds.origin.y

    // 3. Vertical wheel scroll directly on outer ScrollView scrolls further.
    let outerCenter = outer.convert(NSPoint(x: outer.bounds.midX, y: outer.bounds.maxY - 40), to: nil)
    sendScrollWheel(in: window, at: outerCenter, deltaX: 0, deltaY: -80)
    await sleepMs(80)
    let outerY2 = outer.contentView.bounds.origin.y

    let scrollPassed = innerX1 > innerX0 && outerY1 > outerY0 && outerY2 > outerY1
    let scrollDetail = "innerX: \(innerX0)->\(innerX1) (doc=\(inner.documentView?.frame.size ?? .zero), vis=\(inner.contentView.bounds.size)), outerY: \(outerY0)->\(outerY1)->\(outerY2)"
    let sleepState = DisplaySleepState.current()
    if !scrollPassed && sleepState.isDisplayAsleepOrLocked {
      recordSkipped("partB.scrollView.nestedAndWheel", detail: "\(sleepState.description); \(scrollDetail)")
    } else {
      record(
        "partB.scrollView.nestedAndWheel",
        passed: scrollPassed,
        detail: scrollDetail
      )
    }

    await runTrackpadNestedScrollViewChecks(window: window, contentView: contentView)
    await runDeferredScrollLabelChecks(window: window, contentView: contentView)
    await runLabelCacheAndRTLChecks(window: window, contentView: contentView)
    await runScrollViewScrollEventChecks(window: window, contentView: contentView)
  }

  private func labelViews(in root: NSView) -> [NSView] {
    allSubviews(in: root).filter { String(describing: type(of: $0)) == "LabelView" }
  }

  private func findLabelView(in root: NSView, exact: String) -> NSView? {
    labelViews(in: root).first { ($0.accessibilityValue() as? String) == exact }
  }

  private func hasNonEmptyAlphaPixels(_ imageObj: Any?) -> Bool {
    guard let imageObj, CFGetTypeID(imageObj as AnyObject) == CGImage.typeID else {
      return false
    }
    let cgImage = imageObj as! CGImage
    let w = cgImage.width
    let h = cgImage.height
    guard w > 0, h > 0 else { return false }
    var pixels = [UInt8](repeating: 0, count: w * h * 4)
    let cs = CGColorSpaceCreateDeviceRGB()
    let info = CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
    guard let ctx = CGContext(
      data: &pixels,
      width: w,
      height: h,
      bitsPerComponent: 8,
      bytesPerRow: w * 4,
      space: cs,
      bitmapInfo: info
    ) else { return false }
    ctx.draw(cgImage, in: CGRect(x: 0, y: 0, width: w, height: h))
    for i in stride(from: 3, to: pixels.count, by: 4) {
      if pixels[i] > 0 {
        return true
      }
    }
    return false
  }

  private func runDeferredScrollLabelChecks(window: NSWindow, contentView: NSView) async {
    func waitForFrame() async {
      await sleepMs(60)
      contentView.layoutSubtreeIfNeeded()
      window.displayIfNeeded()
      await sleepMs(60)
      contentView.layoutSubtreeIfNeeded()
      window.displayIfNeeded()
    }

    func blankVisibleLabels(in scrollView: NSScrollView) -> (visible: Int, blank: [String]) {
      let labels = labelViews(in: scrollView)
      var visible = 0
      var blank: [String] = []
      for label in labels {
        guard !label.isHiddenOrHasHiddenAncestor, !label.visibleRect.isEmpty else { continue }
        let text = (label.accessibilityValue() as? String) ?? ""
        guard !text.isEmpty else { continue }
        visible += 1
        if label.layer?.contents == nil {
          blank.append(text)
        }
      }
      return (visible, blank)
    }

    // 1. Direct <Text> rows in ScrollView: remove first 80 rows without scrolling.
    _ = evalJS("globalThis.__nitroScrollBridge.setMode('direct'); 'ok'")
    await waitForFrame()
    if let sv = allSubviews(in: contentView).compactMap({ $0 as? NSScrollView }).first {
      // Also check RTL natural alignment on a visible single-line LabelView (numberOfLines=1, no textAlign).
      if let sample = findLabelView(in: sv, exact: "Direct Deferred Row 0") {
        let prevDir = sample.userInterfaceLayoutDirection
        sample.userInterfaceLayoutDirection = .leftToRight
        await waitForFrame()
        CATransaction.flush()
        let ltrGravity = sample.layer?.contentsGravity

        sample.userInterfaceLayoutDirection = .rightToLeft
        await waitForFrame()
        CATransaction.flush()
        let rtlGravity = sample.layer?.contentsGravity

        sample.userInterfaceLayoutDirection = prevDir
        await waitForFrame()
        CATransaction.flush()
        let restoredGravity = sample.layer?.contentsGravity
        record(
          "partB.label.rtlNaturalAlignment",
          passed: ltrGravity == .left && rtlGravity == .right && restoredGravity == .left,
          detail: "ltr=\(String(describing: ltrGravity)) rtl=\(String(describing: rtlGravity)) restored=\(String(describing: restoredGravity))"
        )
      } else {
        record("partB.label.rtlNaturalAlignment", passed: false, detail: "Missing Direct Deferred Row 0")
      }

      let row80Before = findLabelView(in: sv, exact: "Direct Deferred Row 80")
      let deferredBefore = row80Before != nil && row80Before!.visibleRect.isEmpty && row80Before!.layer?.contents == nil
      _ = evalJS("globalThis.__nitroScrollBridge.removeFirst(80); 'ok'")
      await waitForFrame()
      let check = blankVisibleLabels(in: sv)
      let row80After = findLabelView(in: sv, exact: "Direct Deferred Row 80")
      let row80Visible = row80After.map { !$0.visibleRect.isEmpty } ?? false
      let row80HasPixels = hasNonEmptyAlphaPixels(row80After?.layer?.contents)
      record(
        "partB.scrollView.deferredDirectRemove",
        passed: deferredBefore && check.visible >= 10 && check.blank.isEmpty && row80Visible && row80HasPixels,
        detail: "deferredBefore=\(deferredBefore) visible=\(check.visible) blankCount=\(check.blank.count) sampleBlank=\(check.blank.prefix(3)) row80Vis=\(row80Visible) row80Pixels=\(row80HasPixels)"
      )
    } else {
      record("partB.scrollView.deferredDirectRemove", passed: false, detail: "Missing ScrollView")
    }

    // 2. Wrapped row <View><Text/></View>: collapse 1400pt header keeping documentView height identical, then remove first 40 rows.
    _ = evalJS("globalThis.__nitroScrollBridge.setMode('wrapped'); 'ok'")
    await waitForFrame()
    if let sv = allSubviews(in: contentView).compactMap({ $0 as? NSScrollView }).first {
      let row0Before = findLabelView(in: sv, exact: "Wrapped Deferred Row 0")
      let deferredBefore = row0Before != nil && row0Before!.visibleRect.isEmpty && row0Before!.layer?.contents == nil
      let docHeightBefore = sv.documentView?.frame.height ?? 0
      _ = evalJS("globalThis.__nitroScrollBridge.collapseHeader(true); 'ok'")
      await waitForFrame()
      let docHeightAfter = sv.documentView?.frame.height ?? 0
      let checkAfterCollapse = blankVisibleLabels(in: sv)
      let row0After = findLabelView(in: sv, exact: "Wrapped Deferred Row 0")
      let row0Visible = row0After.map { !$0.visibleRect.isEmpty } ?? false
      let row0HasPixels = hasNonEmptyAlphaPixels(row0After?.layer?.contents)

      let row40Before = findLabelView(in: sv, exact: "Wrapped Deferred Row 40")
      let row40Deferred = row40Before != nil && row40Before!.visibleRect.isEmpty && row40Before!.layer?.contents == nil
      _ = evalJS("globalThis.__nitroScrollBridge.removeFirst(40); 'ok'")
      await waitForFrame()
      let checkAfterRemove = blankVisibleLabels(in: sv)
      let row40After = findLabelView(in: sv, exact: "Wrapped Deferred Row 40")
      let row40Visible = row40After.map { !$0.visibleRect.isEmpty } ?? false
      record(
        "partB.scrollView.deferredAncestorMove",
        passed: deferredBefore
          && abs(docHeightBefore - docHeightAfter) < 1
          && checkAfterCollapse.visible >= 10
          && checkAfterCollapse.blank.isEmpty
          && row0Visible
          && row0HasPixels
          && row40Deferred
          && checkAfterRemove.visible >= 10
          && checkAfterRemove.blank.isEmpty
          && row40Visible,
        detail: "def0=\(deferredBefore) docH=\(docHeightBefore)->\(docHeightAfter) collapseVis=\(checkAfterCollapse.visible) collapseBlank=\(checkAfterCollapse.blank.count) row0Pix=\(row0HasPixels) def40=\(row40Deferred) removeVis=\(checkAfterRemove.visible) removeBlank=\(checkAfterRemove.blank.count) row40Vis=\(row40Visible)"
      )

      // 3a. Ancestor unhide on a deferred label inside ScrollView.
      let row41 = findLabelView(in: sv, exact: "Wrapped Deferred Row 41")
      let row41Wrapper = row41?.superview
      var unhidePassed = false
      var unhideDetail = "missing row41"
      if let row41, let row41Wrapper {
        row41Wrapper.isHidden = true
        row41.layer?.contents = nil
        // A size change marks the label's content dirty.
        let size = row41.frame.size
        row41.setFrameSize(NSSize(width: size.width + 1, height: size.height))
        row41.setFrameSize(size)
        await waitForFrame()
        let blankWhileHidden = row41.layer?.contents == nil
        row41Wrapper.isHidden = false
        await waitForFrame()
        let renderedAfterUnhide = hasNonEmptyAlphaPixels(row41.layer?.contents)
        unhidePassed = blankWhileHidden && renderedAfterUnhide
        unhideDetail = "blankWhileHidden=\(blankWhileHidden) renderedAfterUnhide=\(renderedAfterUnhide)"
      }

      // 3b. Transform bringing an offscreen wrapped row (row 120) into viewport (visibleRect remains empty).
      let row120 = findLabelView(in: sv, exact: "Wrapped Deferred Row 120")
      let row120Deferred = row120 != nil && row120!.visibleRect.isEmpty && row120!.layer?.contents == nil
      _ = evalJS("globalThis.__nitroScrollBridge.setTransformTarget(-2200); 'ok'")
      await waitForFrame()
      let row120Rendered = hasNonEmptyAlphaPixels(row120?.layer?.contents)
      _ = evalJS("globalThis.__nitroScrollBridge.setTransformTarget(0); 'ok'")
      record(
        "partB.scrollView.deferredUnhideAndTransform",
        passed: unhidePassed && row120Deferred && row120Rendered,
        detail: "\(unhideDetail) row120Def=\(row120Deferred) row120Rendered=\(row120Rendered)"
      )
    } else {
      record("partB.scrollView.deferredAncestorMove", passed: false, detail: "Missing ScrollView")
    }

    // 4. Shrink documentView while scrolled near bottom so content offset clamps back onto never-seen rows.
    _ = evalJS("globalThis.__nitroScrollBridge.setMode('direct'); 'ok'")
    await waitForFrame()
    if let sv = allSubviews(in: contentView).compactMap({ $0 as? NSScrollView }).first {
      sv.contentView.scroll(to: NSPoint(x: 0, y: 4500))
      sv.reflectScrolledClipView(sv.contentView)
      await waitForFrame()
      let row85Before = findLabelView(in: sv, exact: "Direct Deferred Row 85")
      let row85Deferred = row85Before != nil && row85Before!.visibleRect.isEmpty && row85Before!.layer?.contents == nil
      _ = evalJS("globalThis.__nitroScrollBridge.trimTo(95); 'ok'")
      await waitForFrame()
      let check = blankVisibleLabels(in: sv)
      record(
        "partB.scrollView.deferredShrinkClamp",
        passed: row85Deferred && check.visible >= 10 && check.blank.isEmpty,
        detail: "row85Def=\(row85Deferred) originY=\(sv.contentView.bounds.origin.y) visible=\(check.visible) blank=\(check.blank.count) sample=\(check.blank.prefix(3))"
      )
    }

    // 5. Nested ScrollView: inner horizontal ScrollView starts below fold in outer vertical ScrollView.
    //    Scroll inner to reveal card 8 while STILL offscreen in outer, then scroll ONLY outer into view.
    _ = evalJS("globalThis.__nitroScrollBridge.setMode('nested'); 'ok'")
    await waitForFrame()
    let nestedScrolls = allSubviews(in: contentView).compactMap { $0 as? NSScrollView }
    if nestedScrolls.count >= 2 {
      let outerSv = nestedScrolls[0]
      let innerSv = nestedScrolls[1]
      let card1 = findLabelView(in: innerSv, exact: "Nested H-Card 1")
      let card8 = findLabelView(in: innerSv, exact: "Nested H-Card 8")
      let card1Deferred = card1 != nil && card1!.visibleRect.isEmpty && card1!.layer?.contents == nil
      let card8Deferred = card8 != nil && card8!.visibleRect.isEmpty && card8!.layer?.contents == nil
      // Scroll inner horizontally to far right while inner is still below outer's fold.
      let maxInnerX = max(0, (innerSv.documentView?.frame.width ?? 0) - innerSv.contentView.bounds.width)
      innerSv.contentView.scroll(to: NSPoint(x: maxInnerX, y: 0))
      innerSv.reflectScrolledClipView(innerSv.contentView)
      await waitForFrame()
      let card8StillDeferred = card8 != nil && card8!.visibleRect.isEmpty && card8!.layer?.contents == nil
      // Now scroll ONLY outer vertically so inner enters the viewport showing card 8.
      outerSv.contentView.scroll(to: NSPoint(x: 0, y: 1150))
      outerSv.reflectScrolledClipView(outerSv.contentView)
      await waitForFrame()
      let innerCheckRight = blankVisibleLabels(in: innerSv)
      let card8Rendered = hasNonEmptyAlphaPixels(card8?.layer?.contents)
      // Scroll inner back to 0 to also verify card 1 renders.
      innerSv.contentView.scroll(to: .zero)
      innerSv.reflectScrolledClipView(innerSv.contentView)
      await waitForFrame()
      let innerCheckLeft = blankVisibleLabels(in: innerSv)
      let card1Rendered = hasNonEmptyAlphaPixels(card1?.layer?.contents)
      record(
        "partB.scrollView.deferredNestedScrollView",
        passed: card1Deferred && card8Deferred && card8StillDeferred
          && innerCheckRight.visible >= 1 && innerCheckRight.blank.isEmpty && card8Rendered
          && innerCheckLeft.visible >= 1 && innerCheckLeft.blank.isEmpty && card1Rendered,
        detail: "card1Def=\(card1Deferred) card8Def=\(card8Deferred) card8StillDef=\(card8StillDeferred) rightVis=\(innerCheckRight.visible) rightBlank=\(innerCheckRight.blank.count) card8Pix=\(card8Rendered) leftVis=\(innerCheckLeft.visible) leftBlank=\(innerCheckLeft.blank.count) card1Pix=\(card1Rendered)"
      )
    } else {
      record("partB.scrollView.deferredNestedScrollView", passed: false, detail: "Expected 2 ScrollViews, got \(nestedScrolls.count)")
    }

    // 6. Reparent a deferred wrapped row OUT of ScrollView into a visible host in the same window without resizing it.
    _ = evalJS("globalThis.__nitroScrollBridge.setMode('wrapped'); 'ok'")
    await waitForFrame()
    var reparentWasDeferred = false
    var reparentRendered = false
    var detachReattachRendered = false
    var foundReparent = false
    if let sv = allSubviews(in: contentView).compactMap({ $0 as? NSScrollView }).first,
       let target = findLabelView(in: sv, exact: "Wrapped Deferred Row 150"),
       let rowWrapper = target.superview,
       let origSuper = rowWrapper.superview,
       let target2 = findLabelView(in: sv, exact: "Wrapped Deferred Row 151"),
       let rowWrapper2 = target2.superview {
      foundReparent = true
      reparentWasDeferred = target.visibleRect.isEmpty && target.layer?.contents == nil
        && target2.visibleRect.isEmpty && target2.layer?.contents == nil
      let origOrigin = rowWrapper.frame.origin
      let origOrigin2 = rowWrapper2.frame.origin
      let host = NSView(frame: NSRect(x: 20, y: 20, width: max(300, rowWrapper.frame.width), height: 80))
      host.wantsLayer = true
      contentView.addSubview(host)
      // 6a. Same-window direct reparent without removeFromSuperview or size change.
      rowWrapper.setFrameOrigin(.zero)
      host.addSubview(rowWrapper)
      // 6b. Detach from scroll view first, then reattach outside scroll view without size change.
      rowWrapper2.removeFromSuperview()
      rowWrapper2.setFrameOrigin(NSPoint(x: 0, y: 32))
      host.addSubview(rowWrapper2)
      await waitForFrame()
      reparentRendered = hasNonEmptyAlphaPixels(target.layer?.contents)
      detachReattachRendered = hasNonEmptyAlphaPixels(target2.layer?.contents)
      // Restore before unmounting React mode so teardown stays clean.
      rowWrapper.setFrameOrigin(origOrigin)
      origSuper.addSubview(rowWrapper)
      rowWrapper2.setFrameOrigin(origOrigin2)
      origSuper.addSubview(rowWrapper2)
      host.removeFromSuperview()
    }
    _ = evalJS("globalThis.__nitroScrollBridge.setMode('default'); 'ok'")
    await waitForFrame()
    record(
      "partB.scrollView.deferredReparentOut",
      passed: foundReparent && reparentWasDeferred && reparentRendered && detachReattachRendered,
      detail: "found=\(foundReparent) wasDeferred=\(reparentWasDeferred) directRendered=\(reparentRendered) detachRendered=\(detachReattachRendered)"
    )
  }

  private func runLabelCacheAndRTLChecks(window: NSWindow, contentView: NSView) async {
    // Verify single-line fixed-width text updates still redraw even when NLMarkDirty is skipped.
    _ = evalJS("globalThis.__nitroScrollBridge.setMode('direct'); 'ok'")
    await sleepMs(60)
    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()
    let beforeLabel = findLabelView(in: contentView, exact: "Direct Deferred Row 0")
    let beforeContents = beforeLabel?.layer?.contents as AnyObject?
    _ = evalJS("globalThis.__nitroScrollBridge.setTick(1); 'ok'")
    await sleepMs(60)
    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()
    let afterLabel = findLabelView(in: contentView, exact: "Direct Deferred Row 0 #1")
    let afterContents = afterLabel?.layer?.contents as AnyObject?
    let updated = beforeLabel != nil && afterLabel === beforeLabel
      && beforeContents != nil && afterContents != nil && beforeContents !== afterContents
    _ = evalJS("globalThis.__nitroScrollBridge.setMode('default'); 'ok'")
    await sleepMs(40)
    record(
      "partB.label.singleLineSameSizeRedraw",
      passed: updated,
      detail: "sameView=\(afterLabel === beforeLabel) hadBefore=\(beforeContents != nil) hadAfter=\(afterContents != nil) changed=\(beforeContents !== afterContents)"
    )
  }

  // MARK: - Section 5: TextInput, IME, Edit Menu, Tab Order, Undo

  private func runTextInputChecks(window: NSWindow, contentView: NSView) async {
    guard await clickTab("Tab:Inputs", in: window, contentView: contentView) else { return }
    await runTextInputClickFocusChecks(window: window, contentView: contentView)

    let editors = allSubviews(in: contentView).compactMap { $0 as? NSTextView }
    guard editors.count >= 3 else {
      record("partB.textInput.found", passed: false, detail: "Expected 3 NSTextViews, found \(editors.count)")
      return
    }
    let editor1 = editors[0]
    let editor2 = editors[1]
    let multiEditor = editors[2]

    // Focus editor1 and send real keyDown events (including blocked '9' and single-line Return).
    _ = window.makeFirstResponder(editor1)
    await sleepMs(40)
    sendKeyDown(in: window, characters: "h", keyCode: 4)
    sendKeyDown(in: window, characters: "i", keyCode: 34)
    sendKeyDown(in: window, characters: "9", keyCode: 25) // blocked by onBeforeTextChange
    sendKeyDown(in: window, characters: "!", keyCode: 18)
    sendKeyDown(in: window, characters: "\r", keyCode: 36) // single-line submit must NOT insert newline
    await sleepMs(80)
    record(
      "partB.textInput.typingAndFilter",
      passed: editor1.string == "hi!",
      detail: "editor1='\(editor1.string)'"
    )

    // IME marked text + controlled setText deferral.
    editor1.setMarkedText(
      "に",
      selectedRange: NSRange(location: 1, length: 0),
      replacementRange: NSRange(location: NSNotFound, length: 0)
    )
    await sleepMs(60)
    let hasMarkedBeforeControlled = editor1.hasMarkedText()
    let markedLabel = findText(in: contentView, prefix: "Input 1") ?? ""

    // Trigger controlled setText('CONTROLLED') while IME composition is active -> must be deferred!
    if let controlledBtn = findViewContainingText(in: contentView, exact: "Apply Controlled") {
      sendClick(in: window, view: controlledBtn)
      await sleepMs(80)
    }
    let stillMarkedAfterControlled = editor1.hasMarkedText()
    let textDuringMarked = editor1.string

    // Commit IME composition -> deferred controlled text now applies.
    editor1.insertText("日", replacementRange: NSRange(location: NSNotFound, length: 0))
    await sleepMs(80)
    let textAfterCommit = editor1.string
    record(
      "partB.textInput.imeMarkedText",
      passed: hasMarkedBeforeControlled
        && markedLabel.contains("marked:3-4")
        && stillMarkedAfterControlled
        && textDuringMarked.contains("に")
        && !editor1.hasMarkedText()
        && textAfterCommit == "CONTROLLED",
      detail: "markedBefore=\(hasMarkedBeforeControlled), label=\(markedLabel), during='\(textDuringMarked)', afterCommit='\(textAfterCommit)'"
    )

    // JS replaced the text, so undo must not replay edits recorded against the old text.
    _ = window.makeFirstResponder(editor1)
    let canUndoAfterControlled = editor1.undoManager?.canUndo ?? false
    editor1.undoManager?.undo()
    await sleepMs(40)
    record(
      "partB.textInput.controlledTextClearsUndo",
      passed: !canUndoAfterControlled && editor1.string == "CONTROLLED",
      detail: "canUndo=\(canUndoAfterControlled) afterUndo='\(editor1.string)'"
    )
    await runControlledTextAcrossCompositionsCheck(editor: editor1, contentView: contentView, window: window)
    if editor1.string != "CONTROLLED" { editor1.string = "CONTROLLED" }

    // Standard Edit menu: Cmd+A, Cmd+C, Cmd+X, Cmd+V, Cmd+Z (Undo).
    _ = window.makeFirstResponder(editor1)
    let pasteboard = NSPasteboard.general
    let savedPasteboard = copiedItems(of: pasteboard)
    sendMenuShortcut(characters: "a", modifiers: .command)
    sendMenuShortcut(characters: "c", modifiers: .command)
    let prevGroupsByEvent = editor1.undoManager?.groupsByEvent ?? true
    editor1.undoManager?.groupsByEvent = false

    editor1.undoManager?.beginUndoGrouping()
    sendMenuShortcut(characters: "x", modifiers: .command)
    editor1.undoManager?.endUndoGrouping()
    await sleepMs(40)
    let afterCut = editor1.string

    editor1.breakUndoCoalescing()
    editor1.undoManager?.beginUndoGrouping()
    sendMenuShortcut(characters: "v", modifiers: .command)
    editor1.undoManager?.endUndoGrouping()
    await sleepMs(40)
    let afterPaste = editor1.string

    sendMenuShortcut(characters: "z", modifiers: .command)
    await sleepMs(40)
    let afterUndo = editor1.string
    editor1.undoManager?.groupsByEvent = prevGroupsByEvent
    // Pasted lines join in a single-line input.
    editor1.string = ""
    pasteboard.clearContents()
    pasteboard.setString("one\r\ntwo", forType: .string)
    sendMenuShortcut(characters: "v", modifiers: .command)
    await sleepMs(40)
    let pastedLines = editor1.string
    // Give the user back what they had copied.
    restore(savedPasteboard, to: pasteboard)
    // A drop or a Service hands its text over on a pasteboard of its own.
    editor1.string = ""
    let dropped = NSPasteboard.withUniqueName()
    dropped.setString("three\nfour\r\nfive", forType: .string)
    let readDropped = editor1.readSelection(from: dropped)
    dropped.releaseGlobally()
    let droppedLines = editor1.string
    editor1.string = "CONTROLLED"
    record(
      "partB.textInput.singleLineJoinsLines",
      passed: pastedLines == "one two" && readDropped && droppedLines == "three four five",
      detail: "pasted='\(pastedLines)' dropped='\(droppedLines)' read=\(readDropped)"
        .replacingOccurrences(of: "\r", with: "\\r").replacingOccurrences(of: "\n", with: "\\n")
    )
    runClipboardRestoreCheck()
    record(
      "partB.textInput.editMenuAndUndo",
      passed: afterCut == "" && afterPaste == "CONTROLLED" && afterUndo == "",
      detail: "afterCut='\(afterCut)', afterPaste='\(afterPaste)', afterUndo='\(afterUndo)'"
    )

    // Tab focus order: editor1 -> Tab -> editor2 -> Tab -> multiEditor.
    _ = window.makeFirstResponder(editor1)
    sendKeyDown(in: window, characters: "\t", keyCode: 48)
    await sleepMs(40)
    let focused2 = window.firstResponder === editor2
    sendKeyDown(in: window, characters: "o", keyCode: 31)
    sendKeyDown(in: window, characters: "k", keyCode: 40)
    sendKeyDown(in: window, characters: "\t", keyCode: 48)
    await sleepMs(40)
    let focusedMulti = window.firstResponder === multiEditor
    sendKeyDown(in: window, characters: "L", keyCode: 37)
    sendKeyDown(in: window, characters: "1", keyCode: 18)
    sendKeyDown(in: window, characters: "\r", keyCode: 36)
    sendKeyDown(in: window, characters: "L", keyCode: 37)
    sendKeyDown(in: window, characters: "2", keyCode: 19)
    await sleepMs(80)
    record(
      "partB.textInput.tabOrderAndMultiline",
      passed: focused2 && editor2.string == "ok" && focusedMulti && multiEditor.string == "L1\nL2",
      detail: "focused2=\(focused2)('\(editor2.string)'), focusedMulti=\(focusedMulti)('\(multiEditor.string.replacingOccurrences(of: "\n", with: "\\n"))')"
    )

    captureLayerScreenshot(of: contentView, to: "/tmp/nitro-macos-inputs.png")
  }

  /// A `setText` that waits for a composition still applies when the next composition starts right after that one ends.
  private func runControlledTextAcrossCompositionsCheck(editor: NSTextView, contentView: NSView, window: NSWindow) async {
    let anywhere = NSRange(location: NSNotFound, length: 0)
    editor.setMarkedText("に", selectedRange: NSRange(location: 1, length: 0), replacementRange: anywhere)
    await sleepMs(40)
    if let controlledButton = findViewContainingText(in: contentView, exact: "Apply Controlled") {
      sendClick(in: window, view: controlledButton)
      await sleepMs(80)
    }
    editor.insertText("日", replacementRange: anywhere)
    editor.setMarkedText("ほ", selectedRange: NSRange(location: 1, length: 0), replacementRange: anywhere)
    await sleepMs(80)
    let duringSecond = editor.string
    editor.insertText("本", replacementRange: anywhere)
    await sleepMs(80)
    record(
      "partB.textInput.controlledTextAcrossCompositions",
      passed: duringSecond.contains("日ほ") && editor.string == "CONTROLLED",
      detail: "duringSecond='\(duringSecond)' afterSecond='\(editor.string)'"
    )
  }

  /// The run gives back every item and type the user had copied, not only plain text.
  private func runClipboardRestoreCheck() {
    let pasteboard = NSPasteboard.withUniqueName()
    defer { pasteboard.releaseGlobally() }
    let image = NSPasteboardItem()
    image.setData(Data([0x89, 0x50, 0x4E, 0x47, 0x00, 0xFF]), forType: .png)
    let file = NSPasteboardItem()
    file.setString(URL(fileURLWithPath: "/tmp/nitro-copied.txt").absoluteString, forType: .fileURL)
    let richText = NSPasteboardItem()
    richText.setString("<b>bold</b>", forType: .html)
    richText.setString("bold", forType: .string)
    pasteboard.clearContents()
    pasteboard.writeObjects([image, file, richText])
    func contents() -> [[String: Data]] {
      (pasteboard.pasteboardItems ?? []).map { item in
        Dictionary(uniqueKeysWithValues: item.types.map { ($0.rawValue, item.data(forType: $0) ?? Data()) })
      }
    }
    let before = contents()
    let saved = copiedItems(of: pasteboard)
    pasteboard.clearContents()
    pasteboard.setString("CONTROLLED", forType: .string)
    restore(saved, to: pasteboard)
    let after = contents()
    record(
      "selfTest.restoresTheClipboard",
      passed: before.count == 3 && after == before,
      detail: "before=\(before.map { $0.keys.sorted() }) after=\(after.map { $0.keys.sorted() })"
    )
  }

  /// Copies of the items on `pasteboard` with the data of all their types, which outlive the next `clearContents()`.
  private func copiedItems(of pasteboard: NSPasteboard) -> [NSPasteboardItem] {
    return (pasteboard.pasteboardItems ?? []).map { item in
      let copy = NSPasteboardItem()
      for type in item.types {
        if let data = item.data(forType: type) {
          copy.setData(data, forType: type)
        }
      }
      return copy
    }
  }

  private func restore(_ items: [NSPasteboardItem], to pasteboard: NSPasteboard) {
    pasteboard.clearContents()
    pasteboard.writeObjects(items)
  }

  // MARK: - Section 6: Images & Fonts

  private func runImagesAndFontsChecks(window: NSWindow, contentView: NSView) async {
    guard await clickTab("Tab:Images", in: window, contentView: contentView) else { return }
    await sleepMs(250)
    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()

    let imageViews = allSubviews(in: contentView).filter {
      String(describing: type(of: $0)) == "NitroImageView"
    }
    let populatedCount = imageViews.filter { view in
      let allLayers = collectLayers(view.layer)
      return allLayers.contains { $0.contents != nil }
    }.count
    record(
      "partB.imagesAndFonts.rendered",
      passed: imageViews.count >= 6 && populatedCount == imageViews.count,
      detail: "imageViews=\(imageViews.count), populated=\(populatedCount)"
    )

    captureLayerScreenshot(of: contentView, to: "/tmp/nitro-macos-images.png")
  }

  // MARK: - Section 7: Visuals & Animations

  private func runVisualsAndAnimationsChecks(window: NSWindow, contentView: NSView) async {
    guard await clickTab("Tab:Visuals", in: window, contentView: contentView) else { return }
    await sleepMs(100)
    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()

    // Verify Part A.3 shadow rendering paths: every card casts its shadow from CALayer.shadowPath
    // (GPU); inset and translucent knockout cards add a CAShapeLayer mask.
    let visualsLayers = collectLayers(contentView.layer)
    let gpuShadows = visualsLayers.filter { $0.shadowPath != nil && $0.contents == nil }.count
    let maskedShadows = visualsLayers.filter { $0.shadowPath != nil && $0.mask is CAShapeLayer }.count
    let rasterShadows = visualsLayers.filter { $0.zPosition == -1 && $0.contents != nil && $0.shadowPath == nil }.count
    record(
      "partA3.shadowRenderPaths",
      passed: gpuShadows == 5 && maskedShadows == 2 && rasterShadows == 0,
      detail: "gpuShadowPath=\(gpuShadows) (expected 5), masked=\(maskedShadows) (expected 2), rasterFallback=\(rasterShadows) (expected 0)"
    )

    // Capture shadows + MaskedView PNG via layer render so CALayer masks & shadows are exact.
    captureLayerScreenshot(of: contentView, to: "/tmp/nitro-macos-visuals.png")

    let animBox = findViewContainingText(in: contentView, exact: "Box")
    if let startCurve = findViewContainingText(in: contentView, exact: "Animate Curve"),
       let interruptBtn = findViewContainingText(in: contentView, exact: "Interrupt"),
       let startSpring = findViewContainingText(in: contentView, exact: "Animate Spring"),
       let animBox {
      sendClick(in: window, view: startCurve)
      await sleepMs(50)
      let curveHasAnim = !(animBox.layer?.animationKeys() ?? []).isEmpty

      sendClick(in: window, view: interruptBtn)
      await sleepMs(40)
      let afterInterruptEmpty = (animBox.layer?.animationKeys() ?? []).isEmpty

      sendClick(in: window, view: startSpring)
      await sleepMs(50)
      let springHasAnim = !(animBox.layer?.animationKeys() ?? []).isEmpty

      sendClick(in: window, view: interruptBtn)
      await sleepMs(40)
      record(
        "partB.animator.curveSpringInterrupt",
        passed: curveHasAnim && afterInterruptEmpty && springHasAnim,
        detail: "curveHasAnim=\(curveHasAnim), afterInterruptEmpty=\(afterInterruptEmpty), springHasAnim=\(springHasAnim)"
      )
    } else {
      record("partB.animator.curveSpringInterrupt", passed: false, detail: "Could not locate Animator controls")
    }
  }

  // MARK: - Section 8: Gestures & ViewController Key Listeners

  private func runGesturesAndKeysChecks(window: NSWindow, contentView: NSView) async {
    guard await clickTab("Tab:Gestures", in: window, contentView: contentView) else { return }
    _ = window.makeFirstResponder(nil)

    // 1. numberOfTouchesRequired = 2 must NOT fire on 1-pointer click.
    if let twoTouch = findViewContainingText(in: contentView, prefix: "2-Touch Tap:") {
      sendClick(in: window, view: twoTouch)
      await sleepMs(60)
    }
    let twoTouchResult = findText(in: contentView, prefix: "2-Touch Tap:") ?? "<missing>"

    // 2. Nested child + parent tap: ONLY child fires, touchesAfterEnd == 0.
    if let nestedChild = findViewContainingText(in: contentView, prefix: "Nested Child:") {
      sendClick(in: window, view: nestedChild)
      await sleepMs(60)
    }
    let nestedChildRes = findText(in: contentView, prefix: "Nested Child:") ?? "<missing>"
    let nestedParentRes = findText(in: contentView, prefix: "Nested Parent:") ?? "<missing>"
    let tapHeader = findText(in: contentView, prefix: "Tap Edge Cases") ?? "<missing>"

    // 3. Disabled child tap over enabled parent: ONLY parent fires.
    if let disabledChild = findViewContainingText(in: contentView, prefix: "Disabled Child:") {
      sendClick(in: window, view: disabledChild)
      await sleepMs(60)
    }
    let disabledChildRes = findText(in: contentView, prefix: "Disabled Child:") ?? "<missing>"
    let enabledParentRes = findText(in: contentView, prefix: "Enabled Parent:") ?? "<missing>"

    // 4. Dragging out before mouse-up must NOT fire tap.
    if let dragOut = findViewContainingText(in: contentView, prefix: "DragOut Tap:") {
      let start = dragOut.convert(NSPoint(x: dragOut.bounds.midX, y: dragOut.bounds.midY), to: nil)
      let outside = NSPoint(x: start.x + 120, y: start.y)
      sendMouseSequence(in: window, down: start, drags: [outside], up: outside)
      await sleepMs(60)
    }
    let dragOutRes = findText(in: contentView, prefix: "DragOut Tap:") ?? "<missing>"

    record(
      "partA.5.tapGestureSemantics",
      passed: twoTouchResult == "2-Touch Tap: 0"
        && nestedChildRes == "Nested Child: 1"
        && nestedParentRes == "Nested Parent: 0"
        && tapHeader.contains("touchesAfterEnd=0")
        && disabledChildRes == "Disabled Child: 0"
        && enabledParentRes == "Enabled Parent: 1"
        && dragOutRes == "DragOut Tap: 0",
      detail: "2t=\(twoTouchResult), child=\(nestedChildRes), parent=\(nestedParentRes), header=\(tapHeader), disChild=\(disabledChildRes), enParent=\(enabledParentRes), dragOut=\(dragOutRes)"
    )

    // 5. PanGestureRecognizer drag.
    if let dragMe = findViewContainingText(in: contentView, exact: "Drag Me") {
      let start = dragMe.convert(NSPoint(x: dragMe.bounds.midX, y: dragMe.bounds.midY), to: nil)
      let d1 = NSPoint(x: start.x + 15, y: start.y - 8)
      let d2 = NSPoint(x: start.x + 30, y: start.y - 16)
      let d3 = NSPoint(x: start.x + 45, y: start.y - 24)
      sendMouseSequence(in: window, down: start, drags: [d1, d2, d3], up: d3)
      await sleepMs(80)
    }
    let panText = findText(in: contentView, prefix: "Pan:") ?? "<missing>"
    record(
      "partB.panGesture",
      passed: panText.contains("ended") && panText.contains("dx=45") && panText.contains("dy=24") && panText.contains("t=0"),
      detail: panText
    )

    // 6. LongPressGestureRecognizer. The text comes from React, which can render it late on a busy machine, so the
    // press is held until the text says it began, and released only then.
    var lpBegan = false
    if let lpView = findViewContainingText(in: contentView, prefix: "LongPress:") {
      let center = lpView.convert(NSPoint(x: lpView.bounds.midX, y: lpView.bounds.midY), to: nil)
      if let down = makeMouseEvent(
        .leftMouseDown, at: center, timestamp: ProcessInfo.processInfo.systemUptime, window: window
      ) {
        window.sendEvent(down)
      }
      lpBegan = await waitUntil { self.findText(in: contentView, prefix: "LongPress:") == "LongPress: 1 (began)" }
      if let up = makeMouseEvent(
        .leftMouseUp, at: center, timestamp: ProcessInfo.processInfo.systemUptime, window: window
      ) {
        window.sendEvent(up)
      }
      _ = await waitUntil { self.findText(in: contentView, prefix: "LongPress:") == "LongPress: 1 (ended)" }
    }
    let lpText = findText(in: contentView, prefix: "LongPress:") ?? "<missing>"
    record(
      "partB.longPressGesture",
      passed: lpBegan && lpText == "LongPress: 1 (ended)",
      detail: "\(lpText) beganWhileHeld=\(lpBegan)"
    )

    // 7. ViewController.addOnKeyPressedListener (Cmd+K and plain 'j').
    sendKeyDown(in: window, characters: "k", keyCode: 40, modifiers: .command)
    sendKeyDown(in: window, characters: "j", keyCode: 38, modifiers: [])
    await sleepMs(80)
    let cmdKText = findText(in: contentView, prefix: "Key Cmd+K:") ?? "<missing>"
    let plainJText = findText(in: contentView, prefix: "Key J:") ?? "<missing>"
    record(
      "partB.viewControllerKeyListeners",
      passed: cmdKText == "Key Cmd+K: 1" && plainJText == "Key J: 1",
      detail: "\(cmdKText), \(plainJText)"
    )

    captureLayerScreenshot(of: contentView, to: "/tmp/nitro-macos-gestures.png")
  }

  // MARK: - Part B: Accessibility, Desktop APIs, Pointer/DnD & 20-Window Leak Check

  func evalJS(_ expression: String) -> String? {
    guard let runtime = delegate.activeRuntime else { return nil }
    let url = FileManager.default.temporaryDirectory
      .appendingPathComponent("nitro-eval-\(UUID().uuidString).js")
    do {
      try expression.write(to: url, atomically: true, encoding: .utf8)
      defer { try? FileManager.default.removeItem(at: url) }
      return try runtime.runJavaScript(fromFileURL: url, sourceURL: url)
    } catch {
      failures.append("evalJS failed: \(error) for \(expression)")
      return nil
    }
  }

  private func decodeJSONDict(_ json: String?) -> [String: Any] {
    guard let json, let data = json.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
      return [:]
    }
    return obj
  }

  private func currentProcessRSSBytes() -> UInt64 {
    var info = mach_task_basic_info()
    var count = mach_msg_type_number_t(MemoryLayout<mach_task_basic_info>.size) / 4
    let result = withUnsafeMutablePointer(to: &info) { ptr in
      ptr.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { intPtr in
        task_info(mach_task_self_, task_flavor_t(MACH_TASK_BASIC_INFO), intPtr, &count)
      }
    }
    return result == KERN_SUCCESS ? info.resident_size : 0
  }

  private func runAccessibilityChecks(window: NSWindow, contentView: NSView) async {
    // 1. Counter tab: staticText LabelView + tappable FlippedView as .button with accessibilityPerformPress().
    var textOk = false
    var buttonOk = false
    var pressIncremented = false
    if await clickTab("Tab:Counter", in: window, contentView: contentView) {
      if let countLabel = findTextView(in: contentView, prefix: "Count: ") {
        textOk = countLabel.isAccessibilityElement()
          && countLabel.accessibilityRole() == .staticText
          && (countLabel.accessibilityLabel()?.hasPrefix("Count: ") ?? false)
      }
      if let incBtn = findViewContainingText(in: contentView, exact: "Increment Counter") {
        let beforeText = findText(in: contentView, prefix: "Count: ") ?? ""
        let roleIsButton = incBtn.isAccessibilityElement() && incBtn.accessibilityRole() == .button
        let labelIsTitle = incBtn.accessibilityLabel() == "Increment Counter"
        let performed = incBtn.accessibilityPerformPress()
        await sleepMs(80)
        let afterText = findText(in: contentView, prefix: "Count: ") ?? ""
        buttonOk = roleIsButton && labelIsTitle
        pressIncremented = performed && beforeText != afterText
      }
    }

    // 2. Inputs tab: single-line .textField + multiline .textArea + placeholder label.
    var singleFieldOk = false
    var multiAreaOk = false
    if await clickTab("Tab:Inputs", in: window, contentView: contentView) {
      let editors = allSubviews(in: contentView).compactMap { $0 as? NSTextView }
      if editors.count >= 3 {
        singleFieldOk = editors[0].accessibilityRole() == .textField
          && !(editors[0].accessibilityLabel()?.isEmpty ?? true)
        multiAreaOk = editors[2].accessibilityRole() == .textArea
      }
    }

    // 3. Images tab: images keep the .image role, and those without a label or tap stay out of the accessibility
    // tree, like UIImageView.
    var imageRoleOk = false
    var symbolLabelOk = false
    if await clickTab("Tab:Images", in: window, contentView: contentView) {
      await sleepMs(150)
      let imgViews = allSubviews(in: contentView).filter {
        String(describing: type(of: $0)) == "NitroImageView"
      }
      imageRoleOk = !imgViews.isEmpty && imgViews.allSatisfy {
        !$0.isAccessibilityElement() && $0.accessibilityRole() == .image
      }
      symbolLabelOk = imgViews.contains { view in
        let label = view.accessibilityLabel() ?? ""
        return !label.isEmpty
      }
    }

    record(
      "partB.accessibility.rolesLabelsAndPress",
      passed: textOk && buttonOk && pressIncremented && singleFieldOk && multiAreaOk && imageRoleOk && symbolLabelOk,
      detail: "text=\(textOk), button=\(buttonOk), press=\(pressIncremented), singleField=\(singleFieldOk), multiArea=\(multiAreaOk), imageRole=\(imageRoleOk), symbolLabel=\(symbolLabelOk)"
    )
  }

  private func runDesktopPartBChecks(window: NSWindow, contentView: NSView) async {
    // 1. Core JS desktop checks (window lifecycle/props/autosave/close intercept, private clipboard, notifications, app info/paths/badge/lock, shortcut validation).
    _ = evalJS("globalThis.__nitroDesktopBridge.runCoreChecks()")
    var coreJson = ""
    // Long enough for every wait in the JS checks to run out, so a failure there is reported by name.
    for _ in 0 ..< 600 {
      if let res = evalJS("globalThis.__nitroDesktopBridge.getCoreChecksJson()"), !res.isEmpty {
        coreJson = res
        break
      }
      await sleepMs(50)
    }
    if !coreJson.isEmpty, let data = coreJson.data(using: .utf8),
       let decoded = try? JSONDecoder().decode([JSCheckOutcome].self, from: data) {
      for item in decoded {
        record(item.name, passed: item.passed, detail: item.detail)
      }
    } else {
      record("desktop.coreChecks.present", passed: false, detail: "Timed out waiting for desktop core checks")
    }

    // 2. Menus (App menu bar + Edit menu merge + dynamic update + action callback + Dock menu + Context menu).
    let originalMainMenu = NSApp.mainMenu
    _ = evalJS("globalThis.__nitroDesktopBridge.installTestMenus()")
    await sleepMs(40)
    let mainMenu = NSApp.mainMenu
    let hasEditMerged = mainMenu?.items.contains { $0.title == "Edit" || $0.submenu?.title == "Edit" } ?? false
    let testTopItem = mainMenu?.items.first { $0.title == "TestActions" || $0.submenu?.title == "TestActions" }
    let testSubmenu = testTopItem?.submenu
    let hasSeparator = testSubmenu?.items.contains { $0.isSeparatorItem } ?? false
    let hasDisabled = testSubmenu?.items.first { $0.title == "Always Disabled" }?.isEnabled == false

    // Trigger Ping Action via real NSMenu.performActionForItem(at: 0).
    testSubmenu?.performActionForItem(at: 0)

    // Dynamic updateMenuItem on Toggleable Item.
    _ = evalJS("globalThis.__nitroDesktopBridge.updateTestMenuItem()")
    let updatedItem = testSubmenu?.items.first { $0.title == "Updated Toggle Item" }
    let dynamicUpdateOk = updatedItem != nil
      && updatedItem?.state == .on
      && updatedItem?.isEnabled == false

    // Dock menu via NSApplicationDelegate.applicationDockMenu(_:).
    let dockMenu = delegate.applicationDockMenu(NSApp)
    let hasDockItem = dockMenu?.items.first?.title == "Dock Ping"
    dockMenu?.performActionForItem(at: 0)

    // Context menu via real NSMenu.popUp with non-blocking .common runloop timer dismissal.
    contextMenuObserved = false
    let dismissTimer = Timer(timeInterval: 0.08, repeats: false) { [weak self] _ in
      MainActor.assumeIsolated {
        if let ctxMenu = DesktopDiagnostics.activeContextMenu {
          self?.contextMenuObserved = ctxMenu.items.count >= 3 && ctxMenu.items[1].isSeparatorItem
          ctxMenu.performActionForItem(at: 0)
          ctxMenu.cancelTrackingWithoutAnimation()
        }
      }
    }
    RunLoop.main.add(dismissTimer, forMode: .common)
    _ = evalJS("globalThis.__nitroDesktopBridge.showTestContextMenu()")
    dismissTimer.invalidate()
    await sleepMs(40)
    let observedCtx = contextMenuObserved

    let menuCounts = decodeJSONDict(evalJS("globalThis.__nitroDesktopBridge.getMenuCounts()"))
    let pingHits = (menuCounts["menuPingHits"] as? Int) ?? 0
    let dockHits = (menuCounts["dockMenuHits"] as? Int) ?? 0
    let ctxHits = (menuCounts["contextMenuHits"] as? Int) ?? 0

    _ = evalJS("globalThis.__nitroDesktopBridge.cleanupTestMenus()")
    let dockCleared = delegate.applicationDockMenu(NSApp) == nil
    let appMenuRestored = NSApp.mainMenu === originalMainMenu
      && !(NSApp.mainMenu?.items.contains { $0.submenu?.title == "TestActions" } ?? true)
    record(
      "desktop.menus.appEditMergeDynamicDockContext",
      passed: hasEditMerged && hasSeparator && hasDisabled && dynamicUpdateOk && pingHits == 1
        && hasDockItem && dockHits == 1 && observedCtx && ctxHits == 1 && dockCleared && appMenuRestored,
      detail: "editMerged=\(hasEditMerged), sep=\(hasSeparator), disabled=\(hasDisabled), dynamicUpdate=\(dynamicUpdateOk), pingHits=\(pingHits), dock=\(hasDockItem)/\(dockHits), ctxObserved=\(observedCtx)/\(ctxHits), dockCleared=\(dockCleared), appMenuRestored=\(appMenuRestored)"
    )

    // 3. Tray (create, simulate click opens menu AND reports click, remove -> 0 leftover status items).
    _ = takeTrayMenuOpenReport(menuClicks: 0)
    _ = evalJS("globalThis.__nitroDesktopBridge.createTestTray()")
    await sleepMs(40)
    let trayCountWhileActive = DesktopDiagnostics.activeTrayCount
    final class TrayObservation: @unchecked Sendable {
      var menuObserved = false
      var disabledRespected = false
    }
    let trayObs = TrayObservation()
    let trayDismissTimer = Timer(timeInterval: 0.05, repeats: false) { _ in
      MainActor.assumeIsolated {
        if let trayMenu = DesktopDiagnostics.activeTrayMenu {
          trayObs.menuObserved = trayMenu.items.first?.title == "Tray Item"
          trayObs.disabledRespected = trayMenu.items.first { $0.title == "Tray Disabled" }?.isEnabled == false
          trayMenu.performActionForItem(at: 0)
          trayMenu.cancelTrackingWithoutAnimation()
        }
      }
    }
    RunLoop.main.add(trayDismissTimer, forMode: .common)
    let simulatedClick = DesktopDiagnostics.simulateTrayLeftClick(title: "NitroSelfTest")
    trayDismissTimer.invalidate()
    let trayMenuObserved = trayObs.menuObserved
    let trayDisabledRespected = trayObs.disabledRespected
    await sleepMs(Self.trayLateOpenWaitMs)
    let trayStateBeforeRemove = decodeJSONDict(evalJS("globalThis.__nitroDesktopBridge.getTrayState()"))
    let trayClicks = (trayStateBeforeRemove["clicks"] as? Int) ?? 0
    let trayMenuHits = (trayStateBeforeRemove["menuItemHits"] as? Int) ?? 0
    let trayStateAfterRemove = decodeJSONDict(evalJS("globalThis.__nitroDesktopBridge.removeTestTray()"))
    let trayRemovedFlag = (trayStateAfterRemove["isRemoved"] as? Bool) ?? false
    let trayCountAfterRemove = DesktopDiagnostics.activeTrayCount
    let trayOpens = takeTrayMenuOpenReport(menuClicks: 1)
    record(
      "desktop.tray.createClickRemove",
      passed: trayCountWhileActive == 1 && simulatedClick && trayMenuObserved && trayDisabledRespected
        && trayClicks == 1 && trayMenuHits == 1 && trayRemovedFlag && trayCountAfterRemove == 0 && trayOpens.ok,
      detail: "\(trayOpens.detail), active=\(trayCountWhileActive), clickSim=\(simulatedClick), menuObserved=\(trayMenuObserved), disabledOk=\(trayDisabledRespected), clicks=\(trayClicks), menuHits=\(trayMenuHits), removed=\(trayRemovedFlag), remaining=\(trayCountAfterRemove)"
    )

    // 4. Dialogs (sheet-attached NSOpenPanel, NSSavePanel, NSAlert dismissed programmatically).
    _ = evalJS("globalThis.__nitroDesktopBridge.openDialogHostWindow()")
    await sleepMs(60)
    let hostDialogWin = NSApp.windows.first { $0.title == "Dialog Sheet Host" }

    var openSheetOk = false
    var saveSheetOk = false
    var alertSheetOk = false
    if let hostDialogWin {
      // Open sheet
      _ = evalJS("globalThis.__nitroDesktopBridge.startSheetOpenDialog()")
      for _ in 0 ..< 40 {
        if let sheet = hostDialogWin.attachedSheet as? NSOpenPanel {
          if sheet.allowsMultipleSelection {
            sheet.cancel(nil)
            break
          }
        }
        await sleepMs(30)
      }
      for _ in 0 ..< 40 {
        if let res = evalJS("globalThis.__nitroDesktopBridge.getDialogResult('open')"), !res.isEmpty {
          let dict = decodeJSONDict(res)
          openSheetOk = (dict["canceled"] as? Bool) == true
          break
        }
        await sleepMs(30)
      }

      // Save sheet
      _ = evalJS("globalThis.__nitroDesktopBridge.startSheetSaveDialog()")
      for _ in 0 ..< 40 {
        if let sheet = hostDialogWin.attachedSheet as? NSSavePanel {
          if sheet.nameFieldStringValue == "report.txt" {
            sheet.cancel(nil)
            break
          }
        }
        await sleepMs(30)
      }
      for _ in 0 ..< 40 {
        if let res = evalJS("globalThis.__nitroDesktopBridge.getDialogResult('save')"), !res.isEmpty {
          let dict = decodeJSONDict(res)
          saveSheetOk = (dict["canceled"] as? Bool) == true
          break
        }
        await sleepMs(30)
      }

      // Message box alert sheet
      _ = evalJS("globalThis.__nitroDesktopBridge.startSheetMessageBox()")
      for _ in 0 ..< 40 {
        if let sheet = hostDialogWin.attachedSheet, let sheetContent = sheet.contentView {
          if let confirmBtn = allSubviews(in: sheetContent)
            .compactMap({ $0 as? NSButton })
            .first(where: { $0.title == "Confirm" }) {
            confirmBtn.performClick(nil)
            break
          }
        }
        await sleepMs(30)
      }
      for _ in 0 ..< 40 {
        if let res = evalJS("globalThis.__nitroDesktopBridge.getDialogResult('message')"), !res.isEmpty {
          let dict = decodeJSONDict(res)
          alertSheetOk = (dict["buttonIndex"] as? Int) == 0
          break
        }
        await sleepMs(30)
      }
    }
    _ = evalJS("globalThis.__nitroDesktopBridge.closeDialogHostWindow()")
    await sleepMs(40)
    record(
      "desktop.dialogs.openSaveMessageBoxSheets",
      passed: openSheetOk && saveSheetOk && alertSheetOk,
      detail: "openSheet=\(openSheetOk), saveSheet=\(saveSheetOk), alertSheet=\(alertSheetOk)"
    )

    // 5. Global shortcuts (Carbon RegisterEventHotKey registration + dispatch + unregister).
    let regDict = decodeJSONDict(evalJS("globalThis.__nitroDesktopBridge.registerTestShortcut()"))
    let shortcutId = (regDict["id"] as? String) ?? ""
    let wasRegistered = (regDict["registered"] as? Bool) ?? false
    let dispatched = !shortcutId.isEmpty && DesktopDiagnostics.dispatchShortcut(id: shortcutId)
    let hitsDict = decodeJSONDict(evalJS("globalThis.__nitroDesktopBridge.getShortcutHits()"))
    let shortcutHits = (hitsDict["hits"] as? Int) ?? 0
    let unregDict = decodeJSONDict(evalJS("globalThis.__nitroDesktopBridge.unregisterTestShortcut()"))
    let stillRegistered = (unregDict["registered"] as? Bool) ?? true
    record(
      "desktop.shortcuts.registerDispatchUnregister",
      passed: wasRegistered && dispatched && shortcutHits == 1 && !stillRegistered,
      detail: "id=\(shortcutId), registered=\(wasRegistered), dispatched=\(dispatched), hits=\(shortcutHits), afterUnreg=\(stillRegistered)"
    )

    // 6. App delegate events (lastWindowClosePolicy, quit interception, open-files, deep-link URL, power sleep).
    _ = evalJS("globalThis.__nitroDesktopBridge.setupAppEventListeners()")
    let quitOnLastClosed = delegate.applicationShouldTerminateAfterLastWindowClosed(NSApp)
    let quitIntercepted = delegate.applicationShouldTerminate(NSApp) == .terminateCancel
    let fakeFileURL = URL(fileURLWithPath: "/tmp/nitro-open-file.txt")
    if let fakeDeepLink = URL(string: "nitrodemo://open/item/42") {
      delegate.application(NSApp, open: [fakeFileURL, fakeDeepLink])
    }
    NSWorkspace.shared.notificationCenter.post(name: NSWorkspace.willSleepNotification, object: nil)
    await sleepMs(40)
    let appEvents = decodeJSONDict(evalJS("globalThis.__nitroDesktopBridge.getAppEvents()"))
    let openFiles = (appEvents["openFiles"] as? [String]) ?? []
    let openUrls = (appEvents["openUrls"] as? [String]) ?? []
    let powerEvents = (appEvents["powerEvents"] as? [String]) ?? []
    _ = evalJS("globalThis.__nitroDesktopBridge.resetAppEventListeners()")
    let keepRunningAfterReset = !delegate.applicationShouldTerminateAfterLastWindowClosed(NSApp)
    let terminateNowAfterReset = delegate.applicationShouldTerminate(NSApp) == .terminateNow
    record(
      "desktop.app.delegateEventsAndPolicies",
      passed: quitOnLastClosed && quitIntercepted
        && openFiles.contains("/tmp/nitro-open-file.txt")
        && openUrls.contains("nitrodemo://open/item/42")
        && powerEvents.contains("willSleep")
        && keepRunningAfterReset && terminateNowAfterReset,
      detail: "lastWinQuit=\(quitOnLastClosed)->\(keepRunningAfterReset), quitCancel=\(quitIntercepted)->\(terminateNowAfterReset), files=\(openFiles), urls=\(openUrls), power=\(powerEvents)"
    )

    // 7. Shell (moveToTrash on /tmp file, immediately delete trashed file so Trash stays clean, + validation).
    let trashTarget = "/tmp/nitro-desktop-trash-test-\(UUID().uuidString).txt"
    let createdTmp = FileManager.default.createFile(
      atPath: trashTarget,
      contents: Data("trash-test".utf8)
    )
    _ = evalJS("globalThis.__nitroDesktopBridge.startShellTrashAndRecent('\(trashTarget)')")
    var shellJson = ""
    for _ in 0 ..< 60 {
      if let res = evalJS("globalThis.__nitroDesktopBridge.getShellTrashResult()"), !res.isEmpty {
        shellJson = res
        break
      }
      await sleepMs(30)
    }
    let shellDict = decodeJSONDict(shellJson)
    let trashedPath = (shellDict["trashedPath"] as? String) ?? ""
    let trashError = (shellDict["trashError"] as? String) ?? ""
    let originalGone = !FileManager.default.fileExists(atPath: trashTarget)
    let trashedExisted = !trashedPath.isEmpty && FileManager.default.fileExists(atPath: trashedPath)
    var cleanedTrash = false
    if trashedExisted {
      do {
        try FileManager.default.removeItem(atPath: trashedPath)
        cleanedTrash = !FileManager.default.fileExists(atPath: trashedPath)
      } catch {
        cleanedTrash = false
      }
    }
    let invalidUrlThrew = (shellDict["invalidUrlThrew"] as? Bool) ?? false
    let missingPathThrew = (shellDict["missingPathThrew"] as? Bool) ?? false
    let missingRevealThrew = (shellDict["missingRevealThrew"] as? Bool) ?? false
    record(
      "desktop.shell.moveToTrashAndValidation",
      passed: createdTmp && originalGone && trashedExisted && cleanedTrash
        && invalidUrlThrew && missingPathThrew && missingRevealThrew,
      detail: "created=\(createdTmp), origGone=\(originalGone), trashed=\(trashedExisted), cleanedTrash=\(cleanedTrash), validations=\(invalidUrlThrew)/\(missingPathThrew)/\(missingRevealThrew), err='\(trashError)'"
    )

    await runDesktopInteractiveChecks(window: window, contentView: contentView)
  }

  private func runDesktopPointerDndAndGalleryChecks(window: NSWindow, contentView: NSView) async {
    // Capture gallery screenshots of Windows, Menus, System tabs.
    if await clickTab("Tab:Windows", in: window, contentView: contentView) {
      captureLayerScreenshot(of: contentView, to: "/tmp/nitro-macos-desktop-windows.png")
    }
    if await clickTab("Tab:Menus", in: window, contentView: contentView) {
      captureLayerScreenshot(of: contentView, to: "/tmp/nitro-macos-desktop-menus.png")
    }
    if await clickTab("Tab:System", in: window, contentView: contentView) {
      captureLayerScreenshot(of: contentView, to: "/tmp/nitro-macos-desktop-system.png")
    }

    // Switch to Tab:Pointer and exercise hover, move, right/middle click, cursor, tooltip, focus ring, keys, DnD in & out.
    guard await clickTab("Tab:Pointer", in: window, contentView: contentView) else { return }

    var hoverOk = false
    var rightClickOk = false
    var middleClickOk = false
    var tooltipOk = false
    if let hoverCard = findViewContainingText(in: contentView, exact: "Hover + Right/Middle Click"),
       let interactionView = DesktopDiagnostics.findInteractionView(in: hoverCard) {
      tooltipOk = !(hoverCard.toolTip?.isEmpty ?? true)
      hoverCard.window?.invalidateCursorRects(for: interactionView)
      interactionView.resetCursorRects()

      let center = hoverCard.convert(NSPoint(x: hoverCard.bounds.midX, y: hoverCard.bounds.midY), to: nil)
      let movedPt = NSPoint(x: center.x + 12, y: center.y - 6)
      let ts = ProcessInfo.processInfo.systemUptime
      if let enterEv = makeMouseEvent(.mouseMoved, at: center, timestamp: ts, window: window) {
        interactionView.mouseEntered(with: enterEv)
      }
      if let moveEv = makeMouseEvent(.mouseMoved, at: movedPt, timestamp: ts + 0.01, window: window) {
        interactionView.mouseMoved(with: moveEv)
      }
      await sleepMs(40)
      let hoveredText = findText(in: contentView, prefix: "Hover:") ?? ""
      if let exitEv = makeMouseEvent(.mouseMoved, at: NSPoint(x: -10, y: -10), timestamp: ts + 0.02, window: window) {
        interactionView.mouseExited(with: exitEv)
      }
      await sleepMs(40)
      let exitedText = findText(in: contentView, prefix: "Hover:") ?? ""
      hoverOk = hoveredText.contains("Hover: true") && exitedText.contains("Hover: false")

      // Right click & middle click
      if let rightDown = makeMouseEvent(.rightMouseDown, at: center, timestamp: ts + 0.03, window: window) {
        window.sendEvent(rightDown)
      }
      if let middleDown = makeOtherMouseEvent(at: center, timestamp: ts + 0.04, window: window, buttonNumber: 2) {
        window.sendEvent(middleDown)
      }
      await sleepMs(60)
      let clicksText = findText(in: contentView, prefix: "RightClicks:") ?? ""
      rightClickOk = clicksText.contains("RightClicks: 1")
      middleClickOk = clicksText.contains("MiddleClicks: 1")
    }

    // Focusable view + focus ring + keyDown/keyUp.
    var focusOk = false
    var focusRingOk = false
    var keyEventsOk = false
    if let focusCard = findViewContainingText(in: contentView, exact: "Focusable View + Focus Ring"),
       let focusOverlay = DesktopDiagnostics.findInteractionView(in: focusCard) {
      let became = window.makeFirstResponder(focusOverlay)
      await sleepMs(40)
      let hasRingLayer = (focusCard.layer?.sublayers ?? []).contains { $0 is CAShapeLayer }
      sendKeyDown(in: window, characters: "a", keyCode: 0)
      sendKeyUp(in: window, characters: "a", keyCode: 0)
      await sleepMs(50)
      let focusText = findText(in: contentView, prefix: "Focused:") ?? ""
      focusOk = became && focusText.contains("Focused: true")
      focusRingOk = hasRingLayer
      keyEventsOk = focusText.contains("LastKey: up:a(0)")

      // Capture Tab:Pointer screenshot while focus ring is visible!
      captureLayerScreenshot(of: contentView, to: "/tmp/nitro-macos-desktop-pointer.png")

      _ = window.makeFirstResponder(nil)
      await sleepMs(40)
    } else {
      captureLayerScreenshot(of: contentView, to: "/tmp/nitro-macos-desktop-pointer.png")
    }

    // Drag-and-Drop IN (files + text via private NSPasteboard + MockDraggingInfo).
    var dropInOk = false
    if let dropCard = findViewContainingText(in: contentView, exact: "Drop Target (Files & Text)"),
       let dropOverlay = DesktopDiagnostics.findInteractionView(in: dropCard) {
      let pb = NSPasteboard(name: NSPasteboard.Name("nitro-selftest-dnd-\(UUID().uuidString)"))
      pb.clearContents()
      pb.writeObjects([
        URL(fileURLWithPath: "/tmp/nitro-drop-sample.txt") as NSURL,
        "DroppedHello" as NSString,
      ])
      let loc = dropCard.convert(NSPoint(x: dropCard.bounds.midX, y: dropCard.bounds.midY), to: nil)
      let mockInfo = MockDraggingInfo(pasteboard: pb, window: window, location: loc)
      let enteredOp = dropOverlay.draggingEntered(mockInfo)
      let performed = dropOverlay.performDragOperation(mockInfo)
      await sleepMs(60)
      let dropText = findText(in: contentView, prefix: "Dropped:") ?? ""
      dropInOk = enteredOp == .copy && performed
        && dropText.contains("DroppedHello")
        && dropText.contains("/tmp/nitro-drop-sample.txt")
    }

    // Drag-and-Drop OUT (real NSDraggingItem construction for both text and file payloads).
    var dragOutOk = false
    if let dragCard = findViewContainingText(in: contentView, exact: "Drag Source (Drag Out)") {
      let info = DesktopDiagnostics.inspectDragSource(in: dragCard)
      dragOutOk = info.itemCount == 2 && info.hasText && info.hasFile
    }

    record(
      "desktop.pointerKeyboardFocusDnd",
      passed: hoverOk && rightClickOk && middleClickOk && tooltipOk
        && focusOk && focusRingOk && keyEventsOk && dropInOk && dragOutOk,
      detail: "hover=\(hoverOk), right=\(rightClickOk), middle=\(middleClickOk), tooltip=\(tooltipOk), focus=\(focusOk), ring=\(focusRingOk), keys=\(keyEventsOk), dropIn=\(dropInOk), dragOut=\(dragOutOk)"
    )
  }

  /// Waits for all 20 windows to mount, which takes longer on slow machines.
  private func mountedWindowCounts() async -> [String: Any] {
    var counts: [String: Any] = [:]
    for _ in 0 ..< 50 {
      await sleepMs(100)
      counts = decodeJSONDict(evalJS("globalThis.__nitroDesktopBridge.get20WindowCounts()"))
      if (counts["mountCount"] as? Int) == 20 { break }
    }
    return counts
  }

  private func runDesktop20WindowLeakCheck() async {
    delegate.activeRuntime?.handleMemoryPressure()
    await sleepMs(60)
    let rssBefore = currentProcessRSSBytes()

    // Wave 1: 20 React-rendered windows open -> close -> GC (separates one-time heap warm-up).
    _ = evalJS("globalThis.__nitroDesktopBridge.open20Windows()")
    let wave1OpenDict = await mountedWindowCounts()
    let wave1PeakOpen = (wave1OpenDict["openCount"] as? Int) ?? -1
    let wave1Mounts = (wave1OpenDict["mountCount"] as? Int) ?? -1

    _ = evalJS("globalThis.__nitroDesktopBridge.close20Windows()")
    for _ in 0 ..< 10 {
      delegate.activeRuntime?.handleMemoryPressure()
      await sleepMs(40)
      autoreleasepool {}
    }
    let wave1CloseDict = decodeJSONDict(evalJS("globalThis.__nitroDesktopBridge.get20WindowCounts()"))
    let wave1AfterOpen = (wave1CloseDict["openCount"] as? Int) ?? -1
    let wave1LiveWeak = (wave1CloseDict["liveNativeCount"] as? Int) ?? -1
    let wave1Unmounts = (wave1CloseDict["unmountCount"] as? Int) ?? -1
    let rssAfterWave1 = currentProcessRSSBytes()

    // Wave 2: another 20 windows open -> close -> GC to verify memory stays stable (no linear leak).
    _ = evalJS("globalThis.__nitroDesktopBridge.open20Windows()")
    let wave2OpenDict = await mountedWindowCounts()
    let wave2PeakOpen = (wave2OpenDict["openCount"] as? Int) ?? -1
    let wave2Mounts = (wave2OpenDict["mountCount"] as? Int) ?? -1

    _ = evalJS("globalThis.__nitroDesktopBridge.close20Windows()")
    for _ in 0 ..< 10 {
      delegate.activeRuntime?.handleMemoryPressure()
      await sleepMs(40)
      autoreleasepool {}
    }
    let wave2CloseDict = decodeJSONDict(evalJS("globalThis.__nitroDesktopBridge.get20WindowCounts()"))
    let wave2AfterOpen = (wave2CloseDict["openCount"] as? Int) ?? -1
    let wave2LiveWeak = (wave2CloseDict["liveNativeCount"] as? Int) ?? -1
    let wave2Unmounts = (wave2CloseDict["unmountCount"] as? Int) ?? -1
    let rssAfterWave2 = currentProcessRSSBytes()

    let beforeMB = Double(rssBefore) / (1024.0 * 1024.0)
    let wave1MB = Double(rssAfterWave1) / (1024.0 * 1024.0)
    let wave2MB = Double(rssAfterWave2) / (1024.0 * 1024.0)
    let wave2DeltaMB = wave2MB - wave1MB

    record(
      "desktop.window.20WindowLeakCheck",
      passed: wave1PeakOpen == 20 && wave1Mounts == 20 && wave1AfterOpen == 0 && wave1Unmounts == 20 && wave1LiveWeak == 0
        && wave2PeakOpen == 20 && wave2Mounts == 20 && wave2AfterOpen == 0 && wave2Unmounts == 20 && wave2LiveWeak == 0
        && wave2DeltaMB < 16.0,
      detail: String(
        format: "wave1=(open=%d,m=%d,u=%d,weak=%d) wave2=(open=%d,m=%d,u=%d,weak=%d) rssMB=%.1f->%.1f->%.1f(wave2Delta=%+.1f)",
        wave1PeakOpen,
        wave1Mounts,
        wave1Unmounts,
        wave1LiveWeak,
        wave2PeakOpen,
        wave2Mounts,
        wave2Unmounts,
        wave2LiveWeak,
        beforeMB,
        wave1MB,
        wave2MB,
        wave2DeltaMB
      )
    )
  }

  private func makeOtherMouseEvent(
    at point: NSPoint,
    timestamp: TimeInterval,
    window: NSWindow,
    buttonNumber: Int
  ) -> NSEvent? {
    guard let cg = CGEvent(
      mouseEventSource: nil,
      mouseType: .otherMouseDown,
      mouseCursorPosition: .zero,
      mouseButton: CGMouseButton(rawValue: UInt32(buttonNumber)) ?? .center
    ) else {
      return nil
    }
    cg.setIntegerValueField(.mouseEventButtonNumber, value: Int64(buttonNumber))
    // Use NSEvent with exact windowNumber and locationInWindow via mouseEvent when possible,
    // falling back to CGEvent-backed NSEvent.
    eventCounter += 1
    if let base = NSEvent.mouseEvent(
      with: .otherMouseDown,
      location: point,
      modifierFlags: [],
      timestamp: timestamp,
      windowNumber: window.windowNumber,
      context: nil,
      eventNumber: eventCounter,
      clickCount: 1,
      pressure: 1.0
    ), let baseCG = base.cgEvent?.copy() {
      baseCG.setIntegerValueField(.mouseEventButtonNumber, value: Int64(buttonNumber))
      return NSEvent(cgEvent: baseCG) ?? base
    }
    return NSEvent(cgEvent: cg)
  }

  private func sendKeyUp(
    in window: NSWindow,
    characters: String,
    keyCode: UInt16,
    modifiers: NSEvent.ModifierFlags = []
  ) {
    let ts = ProcessInfo.processInfo.systemUptime
    guard let event = NSEvent.keyEvent(
      with: .keyUp,
      location: .zero,
      modifierFlags: modifiers,
      timestamp: ts,
      windowNumber: window.windowNumber,
      context: nil,
      characters: characters,
      charactersIgnoringModifiers: characters,
      isARepeat: false,
      keyCode: keyCode
    ) else {
      return
    }
    window.sendEvent(event)
  }

  // MARK: - Section 9: Reload Lifecycle & Weak-Ref Release

  private final class WeakBox<T: AnyObject> {
    weak var value: T?
    init(_ value: T?) { self.value = value }
  }

  private func triggerReloadAndCaptureWeakRefs() async -> (
    runtime: WeakBox<JSRuntime>,
    window: WeakBox<NSWindow>,
    vc: WeakBox<NSViewController>,
    contentView: WeakBox<NSView>
  )? {
    guard let oldWindow = delegate.window, let oldContent = oldWindow.contentView else {
      record("partA.7.reloadWeakRefs", passed: false, detail: "Missing window before reload")
      return nil
    }
    guard await clickTab("Tab:Counter", in: oldWindow, contentView: oldContent) else { return nil }

    let boxes = (
      runtime: WeakBox(delegate.activeRuntime),
      window: WeakBox(delegate.window),
      vc: WeakBox(oldWindow.contentViewController),
      contentView: WeakBox(oldWindow.contentView)
    )

    guard let reloadButton = findViewContainingText(in: oldContent, exact: "Reload Runtime") else {
      record("partA.7.reloadButton", passed: false, detail: "Could not locate Reload Runtime button")
      return nil
    }
    sendClick(in: oldWindow, view: reloadButton)
    return boxes
  }

  private func runReloadLifecycleCheck() async {
    guard let boxes = await triggerReloadAndCaptureWeakRefs() else { return }

    // Drain main runloop & autorelease pools so AppKit releases torn-down window/views.
    for _ in 0 ..< 10 {
      await sleepMs(60)
      autoreleasepool {}
    }

    let runtimeReleased = boxes.runtime.value == nil
    let windowReleased = boxes.window.value == nil
    let vcReleased = boxes.vc.value == nil
    let contentViewReleased = boxes.contentView.value == nil
    let newWindowMounted = delegate.window != nil && delegate.window !== boxes.window.value
    let newCounter = delegate.window?.contentView.flatMap { findText(in: $0, prefix: "Count: ") } ?? "<missing>"

    record(
      "partA.7.reloadWeakRefs",
      passed: runtimeReleased && windowReleased && vcReleased && contentViewReleased && newWindowMounted && newCounter == "Count: 0",
      detail: "runtimeNil=\(runtimeReleased), windowNil=\(windowReleased), vcNil=\(vcReleased), contentViewNil=\(contentViewReleased), newMounted=\(newWindowMounted), newCounter=\(newCounter)"
    )
  }

  // MARK: - Output & Exit

  private func finish() {
    let failedCount = failures.count
    let skippedCount = skipped.count
    // Not `failures.count`: a failure can come from a helper, without a check of its own.
    let passedCount = details.count - checksNotPassed.count
    let displayState = DisplaySleepState.current().description
    let summary = SelfTestSummary(
      passed: failures.isEmpty && skipped.isEmpty,
      checksPassed: passedCount,
      checksFailed: failedCount,
      checksSkipped: skippedCount,
      displayState: displayState,
      screenshots: screenshots,
      skipped: skipped,
      failures: failures,
      details: details
    )
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
    do {
      let data = try encoder.encode(summary)
      guard let json = String(data: data, encoding: .utf8) else {
        fputs("SELF_TEST_ERROR: Failed to decode summary JSON as UTF-8\n", stderr)
        exit(1)
      }
      print("SELF_TEST_RESULT:\n\(json)")
      if let outputPath = ProcessInfo.processInfo.environment["NITRO_MACOS_SELF_TEST_OUTPUT"] {
        try data.write(to: URL(fileURLWithPath: outputPath))
      }
    } catch {
      fputs("SELF_TEST_ERROR: Failed to serialize or write self-test output: \(error)\n", stderr)
      exit(1)
    }
    fflush(stdout)
    // Exit codes: 0 = all passed, 1 = failures, 2 = zero failures with skipped checks (e.g. display asleep).
    if !failures.isEmpty {
      exit(1)
    }
    if !skipped.isEmpty {
      exit(2)
    }
    exit(0)
  }

  // MARK: - Event Helpers

  func clickTab(_ label: String, in window: NSWindow, contentView: NSView) async -> Bool {
    guard let tabView = findViewContainingText(in: contentView, exact: label) else {
      record("nav.\(label)", passed: false, detail: "Could not locate tab '\(label)'")
      return false
    }
    sendClick(in: window, view: tabView)
    await sleepMs(120)
    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()
    return true
  }

  private func makeMouseEvent(
    _ type: NSEvent.EventType,
    at point: NSPoint,
    timestamp: TimeInterval,
    window: NSWindow,
    clickCount: Int = 1
  ) -> NSEvent? {
    eventCounter += 1
    return NSEvent.mouseEvent(
      with: type,
      location: point,
      modifierFlags: [],
      timestamp: timestamp,
      windowNumber: window.windowNumber,
      context: nil,
      eventNumber: eventCounter,
      clickCount: clickCount,
      pressure: type == .leftMouseUp ? 0.0 : 1.0
    )
  }

  func sendClick(in window: NSWindow, view: NSView) {
    let center = NSPoint(x: view.bounds.midX, y: view.bounds.midY)
    let windowPoint = view.convert(center, to: nil)
    sendClickAtWindowPoint(in: window, point: windowPoint)
  }

  func sendClickAtWindowPoint(in window: NSWindow, point: NSPoint) {
    let ts = ProcessInfo.processInfo.systemUptime
    guard let down = makeMouseEvent(.leftMouseDown, at: point, timestamp: ts, window: window),
          let up = makeMouseEvent(.leftMouseUp, at: point, timestamp: ts + 0.02, window: window) else {
      failures.append("Failed to create mouse events at \(point)")
      return
    }
    window.sendEvent(down)
    window.sendEvent(up)
  }

  private func sendMouseSequence(
    in window: NSWindow,
    down: NSPoint,
    drags: [NSPoint],
    up: NSPoint
  ) {
    let base = ProcessInfo.processInfo.systemUptime
    if let downEvent = makeMouseEvent(.leftMouseDown, at: down, timestamp: base, window: window) {
      window.sendEvent(downEvent)
    }
    for (index, pt) in drags.enumerated() {
      if let dragEvent = makeMouseEvent(
        .leftMouseDragged,
        at: pt,
        timestamp: base + 0.015 * Double(index + 1),
        window: window
      ) {
        window.sendEvent(dragEvent)
      }
    }
    if let upEvent = makeMouseEvent(
      .leftMouseUp,
      at: up,
      timestamp: base + 0.015 * Double(drags.count + 1),
      window: window
    ) {
      window.sendEvent(upEvent)
    }
  }

  private func sendScrollWheel(
    in window: NSWindow,
    at windowPoint: NSPoint,
    deltaX: Int32,
    deltaY: Int32
  ) {
    guard let cgEvent = CGEvent(
      scrollWheelEvent2Source: nil,
      units: .pixel,
      wheelCount: 2,
      wheel1: deltaY,
      wheel2: deltaX,
      wheel3: 0
    ) else {
      failures.append("Failed to create CGEvent scrollWheel")
      return
    }
    // Position CGEvent at the windowPoint in screen coords (CGEvent uses top-left display origin).
    let screenPoint = window.convertPoint(toScreen: windowPoint)
    if let primaryHeight = NSScreen.screens.first?.frame.height {
      cgEvent.location = CGPoint(x: screenPoint.x, y: primaryHeight - screenPoint.y)
    }
    guard let nsEvent = NSEvent(cgEvent: cgEvent) else {
      failures.append("Failed to convert scrollWheel CGEvent to NSEvent")
      return
    }
    // Deliver directly to the hit view at `windowPoint` through AppKit's responder chain.
    if let contentView = window.contentView {
      let contentPoint = contentView.convert(windowPoint, from: nil)
      let superPoint = contentView.superview.map { contentView.convert(contentPoint, to: $0) } ?? contentPoint
      if let hit = contentView.hitTest(superPoint) {
        hit.scrollWheel(with: nsEvent)
        return
      }
    }
    window.sendEvent(nsEvent)
  }

  func sendKeyDown(
    in window: NSWindow,
    characters: String,
    keyCode: UInt16,
    modifiers: NSEvent.ModifierFlags = []
  ) {
    let ts = ProcessInfo.processInfo.systemUptime
    guard let event = NSEvent.keyEvent(
      with: .keyDown,
      location: .zero,
      modifierFlags: modifiers,
      timestamp: ts,
      windowNumber: window.windowNumber,
      context: nil,
      characters: characters,
      charactersIgnoringModifiers: characters,
      isARepeat: false,
      keyCode: keyCode
    ) else {
      failures.append("Failed to create keyDown event for '\(characters)'")
      return
    }
    window.sendEvent(event)
  }

  private func findMenuItem(in menu: NSMenu, keyEquivalent: String) -> NSMenuItem? {
    for item in menu.items {
      if item.keyEquivalent == keyEquivalent && item.action != nil {
        return item
      }
      if let submenu = item.submenu, let found = findMenuItem(in: submenu, keyEquivalent: keyEquivalent) {
        return found
      }
    }
    return nil
  }

  private func sendMenuShortcut(characters: String, modifiers: NSEvent.ModifierFlags) {
    guard let window = delegate.window else { return }
    guard let mainMenu = NSApp.mainMenu,
          let menuItem = findMenuItem(in: mainMenu, keyEquivalent: characters),
          let action = menuItem.action else {
      failures.append("Missing Edit menu item for keyEquivalent '\(characters)'")
      return
    }
    // Walk the responder chain from window.firstResponder using the real Edit menu item's action
    // so non-activating (.accessory) self-tests exercise the Edit menu without stealing focus.
    var responder: NSResponder? = window.firstResponder
    while let current = responder {
      if current.responds(to: action) {
        if !NSApp.sendAction(action, to: current, from: menuItem) {
          failures.append("Menu action \(action) failed on responder \(type(of: current))")
        }
        return
      }
      responder = current.nextResponder
    }
    failures.append("No responder in chain handles menu action \(action) for '\(characters)'")
  }

  // MARK: - View Tree Queries & Screenshots

  func allSubviews(in root: NSView) -> [NSView] {
    var result: [NSView] = [root]
    for subview in root.subviews {
      result.append(contentsOf: allSubviews(in: subview))
    }
    return result
  }

  func collectLayers(_ layer: CALayer?) -> [CALayer] {
    guard let layer else { return [] }
    var result: [CALayer] = [layer]
    for sub in layer.sublayers ?? [] {
      result.append(contentsOf: collectLayers(sub))
    }
    return result
  }

  /// Text reports the static-text role, or the button role when it has a tap gesture.
  private func showsText(_ view: NSView) -> Bool {
    let role = view.accessibilityRole()
    return role == .staticText || role == .button
  }

  func findText(in root: NSView, prefix: String) -> String? {
    for view in allSubviews(in: root) {
      if showsText(view),
         let value = view.accessibilityValue() as? String,
         value.hasPrefix(prefix) {
        return value
      }
    }
    return nil
  }

  private func findVisibleText(in root: NSView, containing needle: String) -> String? {
    for view in allSubviews(in: root) where !view.isHiddenOrHasHiddenAncestor {
      if view.accessibilityRole() == .staticText,
         let value = view.accessibilityValue() as? String,
         value.contains(needle) {
        return value
      }
    }
    return nil
  }

  func findTextView(in root: NSView, prefix: String) -> NSView? {
    for view in allSubviews(in: root) {
      if showsText(view),
         let value = view.accessibilityValue() as? String,
         value.hasPrefix(prefix) {
        return view
      }
    }
    return nil
  }

  func findViewContainingText(in root: NSView, exact: String) -> NSView? {
    for view in allSubviews(in: root) {
      if view.accessibilityRole() == .staticText,
         let value = view.accessibilityValue() as? String,
         value == exact {
        return view.superview
      }
    }
    return nil
  }

  private func findViewContainingText(in root: NSView, prefix: String) -> NSView? {
    for view in allSubviews(in: root) {
      if view.accessibilityRole() == .staticText,
         let value = view.accessibilityValue() as? String,
         value.hasPrefix(prefix) {
        return view.superview
      }
    }
    return nil
  }

  func captureScreenshot(of view: NSView, to path: String) {
    do {
      let bounds = view.bounds
      guard let rep = view.bitmapImageRepForCachingDisplay(in: bounds) else {
        throw NSError(domain: "SelfTest", code: 1, userInfo: [
          NSLocalizedDescriptionKey: "Failed to allocate NSBitmapImageRep for \(bounds)",
        ])
      }
      view.cacheDisplay(in: bounds, to: rep)
      guard let pngData = rep.representation(using: .png, properties: [:]) else {
        throw NSError(domain: "SelfTest", code: 2, userInfo: [
          NSLocalizedDescriptionKey: "Failed to encode PNG data",
        ])
      }
      try pngData.write(to: URL(fileURLWithPath: path))
      screenshots.append(path)
    } catch {
      failures.append("Screenshot failed (\(path)): \(error)")
    }
  }

  private func captureLayerScreenshot(of view: NSView, to path: String) {
    do {
      view.layoutSubtreeIfNeeded()
      view.displayIfNeeded()
      let scale = view.window?.backingScaleFactor ?? 2
      let width = max(1, Int(ceil(view.bounds.width * scale)))
      let height = max(1, Int(ceil(view.bounds.height * scale)))

      // Prefer GPU CARenderer (Metal) so hardware-composited CALayer.shadowPath renders
      // identically to on-screen presentation without altering production rendering.
      if let layer = view.layer,
         let device = MTLCreateSystemDefaultDevice(),
         let queue = device.makeCommandQueue() {
        let descriptor = MTLTextureDescriptor.texture2DDescriptor(
          pixelFormat: .bgra8Unorm,
          width: width,
          height: height,
          mipmapped: false
        )
        descriptor.usage = [.renderTarget, .shaderRead]
        descriptor.storageMode = .shared
        if let texture = device.makeTexture(descriptor: descriptor) {
          // Temporarily reparent contentView's sublayers onto a plain non-flipped CALayer
          // (matching NSThemeFrame) so Metal CARenderer composites GPU CALayer.shadowPath & masks.
          CATransaction.begin()
          CATransaction.setDisableActions(true)
          let sublayers = layer.sublayers ?? []
          let host = CALayer()
          host.frame = CGRect(x: 0, y: 0, width: width, height: height)
          host.backgroundColor = layer.backgroundColor ?? NSColor.windowBackgroundColor.cgColor
          host.isGeometryFlipped = false
          let container = CALayer()
          container.frame = CGRect(x: 0, y: 0, width: view.bounds.width, height: view.bounds.height)
          container.anchorPoint = .zero
          container.position = .zero
          container.transform = CATransform3DMakeScale(scale, scale, 1)
          container.isGeometryFlipped = layer.isGeometryFlipped
          for sub in sublayers {
            sub.removeFromSuperlayer()
            container.addSublayer(sub)
          }
          host.addSublayer(container)
          CATransaction.commit()

          let colorSpace = CGColorSpaceCreateDeviceRGB()
          let renderer = CARenderer(
            mtlTexture: texture,
            options: [
              kCARendererMetalCommandQueue: queue,
              kCARendererColorSpace: colorSpace,
            ]
          )
          renderer.layer = host
          renderer.bounds = CGRect(x: 0, y: 0, width: width, height: height)
          CATransaction.flush()
          renderer.beginFrame(atTime: CACurrentMediaTime(), timeStamp: nil)
          renderer.addUpdate(renderer.bounds)
          renderer.render()
          renderer.endFrame()
          if let commandBuffer = queue.makeCommandBuffer() {
            commandBuffer.commit()
            commandBuffer.waitUntilCompleted()
          }

          CATransaction.begin()
          CATransaction.setDisableActions(true)
          for sub in sublayers {
            sub.removeFromSuperlayer()
            layer.addSublayer(sub)
          }
          CATransaction.commit()
          CATransaction.flush()

          let bytesPerRow = width * 4
          var bgra = [UInt8](repeating: 0, count: bytesPerRow * height)
          texture.getBytes(
            &bgra,
            bytesPerRow: bytesPerRow,
            from: MTLRegionMake2D(0, 0, width, height),
            mipmapLevel: 0
          )

          let pixelBytes: [UInt8]
          if host.isGeometryFlipped {
            pixelBytes = bgra
          } else {
            var flipped = [UInt8](repeating: 0, count: bytesPerRow * height)
            for row in 0 ..< height {
              let srcStart = (height - 1 - row) * bytesPerRow
              let dstStart = row * bytesPerRow
              flipped.replaceSubrange(dstStart ..< (dstStart + bytesPerRow), with: bgra[srcStart ..< (srcStart + bytesPerRow)])
            }
            pixelBytes = flipped
          }

          let bitmapInfo = CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
          if let provider = CGDataProvider(data: Data(pixelBytes) as CFData),
             let cgImage = CGImage(
               width: width,
               height: height,
               bitsPerComponent: 8,
               bitsPerPixel: 32,
               bytesPerRow: bytesPerRow,
               space: colorSpace,
               bitmapInfo: CGBitmapInfo(rawValue: bitmapInfo),
               provider: provider,
               decode: nil,
               shouldInterpolate: true,
               intent: .defaultIntent
             ) {
            let rep = NSBitmapImageRep(cgImage: cgImage)
            rep.size = view.bounds.size
            if let pngData = rep.representation(using: .png, properties: [:]) {
              try pngData.write(to: URL(fileURLWithPath: path))
              screenshots.append(path)
              return
            }
          }
        }
      }

      guard let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil,
        pixelsWide: width,
        pixelsHigh: height,
        bitsPerSample: 8,
        samplesPerPixel: 4,
        hasAlpha: true,
        isPlanar: false,
        colorSpaceName: .deviceRGB,
        bytesPerRow: width * 4,
        bitsPerPixel: 32
      ) else {
        throw NSError(domain: "SelfTest", code: 3, userInfo: [
          NSLocalizedDescriptionKey: "Failed to allocate bitmap rep",
        ])
      }
      rep.size = view.bounds.size
      guard let graphicsContext = NSGraphicsContext(bitmapImageRep: rep) else {
        throw NSError(domain: "SelfTest", code: 4, userInfo: [
          NSLocalizedDescriptionKey: "Failed to create NSGraphicsContext",
        ])
      }
      let cgContext = graphicsContext.cgContext
      cgContext.saveGState()
      cgContext.translateBy(x: 0, y: view.bounds.height)
      cgContext.scaleBy(x: 1, y: -1)
      if let layer = view.layer {
        layer.render(in: cgContext)
      }
      cgContext.restoreGState()
      guard let pngData = rep.representation(using: .png, properties: [:]) else {
        throw NSError(domain: "SelfTest", code: 5, userInfo: [
          NSLocalizedDescriptionKey: "Failed to encode layer PNG",
        ])
      }
      try pngData.write(to: URL(fileURLWithPath: path))
      screenshots.append(path)
    } catch {
      failures.append("Layer screenshot failed (\(path)): \(error)")
    }
  }
}

@MainActor
final class MockDraggingInfo: NSObject, NSDraggingInfo {
  let draggingDestinationWindow: NSWindow?
  let draggingSourceOperationMask: NSDragOperation = .copy
  let draggingLocation: NSPoint
  let draggedImageLocation: NSPoint = .zero
  let draggedImage: NSImage? = nil
  let draggingPasteboard: NSPasteboard
  let draggingSource: Any? = nil
  let draggingSequenceNumber: Int = 1
  var draggingFormation: NSDraggingFormation = .default
  var animatesToDestination: Bool = false
  var numberOfValidItemsForDrop: Int = 1
  let springLoadingHighlight: NSSpringLoadingHighlight = .none

  init(pasteboard: NSPasteboard, window: NSWindow, location: NSPoint) {
    self.draggingPasteboard = pasteboard
    self.draggingDestinationWindow = window
    self.draggingLocation = location
    super.init()
  }

  func slideDraggedImage(to screenPoint: NSPoint) {}

  func enumerateDraggingItems(
    options enumOpts: NSDraggingItemEnumerationOptions,
    for view: NSView?,
    classes classArray: [AnyClass],
    searchOptions: [NSPasteboard.ReadingOptionKey: Any],
    using block: (NSDraggingItem, Int, UnsafeMutablePointer<ObjCBool>) -> Void
  ) {}

  func resetSpringLoading() {}
}
