import AppKit
import Darwin
import Foundation
import ImageIO
import NitroUIRenderer
import QuartzCore
import UniformTypeIdentifiers

extension SelfTestRunner {
  /// Image pipeline, Liquid Glass and `Linking` regressions.
  func runImageFixesChecks(window: NSWindow, contentView: NSView) async {
    await runLinkingSchemeChecks()
    runImageTransformPointSizeChecks()
    runNonFiniteImageSizeChecks()
    await runMissingResourceRejectionCheck()
    await runImageOrientationChecks()
    runCMYKPixelDataCheck()
    guard await clickTab("Tab:Images", in: window, contentView: contentView) else { return }
    await sleepMs(250)
    await runUntintedSymbolAppearanceChecks(window: window, contentView: contentView)
    await runImageDecodeTimingChecks(window: window, contentView: contentView)
    await runGlassEffectFadeChecks(window: window, contentView: contentView)
    await runGlassTransformAfterOpacityChecks(window: window, contentView: contentView)
  }

  // MARK: - Linking

  /// `Linking.openURL` from `nitro-links`, which `prepare` links with the AppKit implementation, refuses `file:` URLs
  /// and scheme-less strings before anything is handed to Launch Services, by rejecting its promise as iOS does
  /// rather than throwing.
  private func runLinkingSchemeChecks() async {
    let script = """
      (() => {
        const openURL = globalThis.__nitroParityBridge.openURL
        const results = {}
        globalThis.__nitroLinkingResults = results
        const attempt = (key, url) => {
          try {
            openURL(url).then(
              () => { results[key] = 'opened' },
              (error) => { results[key] = 'rejected: ' + String(error && error.message ? error.message : error) },
            )
          } catch (error) {
            results[key] = 'threw: ' + String(error && error.message ? error.message : error)
          }
        }
        attempt('file', 'file:///nitro-missing/run.command')
        attempt('upperFile', 'FILE:///nitro-missing/run.command')
        attempt('relative', 'example.com/path')
        attempt('absolutePath', '/tmp/notes.txt')
        return 'ok'
      })()
      """
    _ = evalJS(script)
    var result: [String: String] = [:]
    for _ in 0 ..< 50 {
      await sleepMs(10)
      result = evalJSONStrings("JSON.stringify(globalThis.__nitroLinkingResults ?? {})") ?? [:]
      if result.count == 4 { break }
    }
    _ = evalJS("globalThis.__nitroLinkingResults = undefined; 'ok'")
    let file = result["file"] ?? ""
    let upperFile = result["upperFile"] ?? ""
    let relative = result["relative"] ?? ""
    let absolutePath = result["absolutePath"] ?? ""
    record(
      "imageFixes.linking.rejectsUnsafeInput",
      passed: [file, upperFile, relative, absolutePath].allSatisfy { $0.hasPrefix("rejected: ") }
        && file.contains("DesktopShell.openPath") && upperFile.contains("DesktopShell.openPath")
        && relative.contains("no scheme") && absolutePath.contains("no scheme"),
      detail: "file=\(file) | FILE=\(upperFile) | relative=\(relative) | path=\(absolutePath)"
    )
  }

  // MARK: - Transforms keep point sizes

  /// A 2x image (20x16 pixels, 10x8 points) keeps reporting points after mirror, rotate and renderInto.
  private func runImageTransformPointSizeChecks() {
    guard let pixels = makeSolidImage(width: 20, height: 16, color: NSColor.systemRed) else {
      record("imageFixes.transforms.pointSize", passed: false, detail: "Could not create the test bitmap")
      return
    }
    do {
      let base = try HybridImage(nsImage: NSImage(cgImage: pixels, size: NSSize(width: 10, height: 8)))
      let overlay = try HybridImage(nsImage: NSImage(cgImage: pixels, size: NSSize(width: 10, height: 8)))
      let mirrored = try base.mirrorHorizontally()
      let rotated = try base.rotate(degrees: 90, allowFastFlagRotation: nil)
      let composited = try base.renderInto(image: overlay, x: 1, y: 1, width: 4, height: 4)
      let sizes = [mirrored, rotated, composited].map { "\(Int($0.width))x\(Int($0.height))" }
      record(
        "imageFixes.transforms.pointSize",
        passed: sizes == ["10x8", "8x10", "10x8"],
        detail: "mirror, rotate(90), renderInto = \(sizes)"
      )
    } catch {
      record("imageFixes.transforms.pointSize", passed: false, detail: "threw \(error)")
    }
  }

  // MARK: - Non-finite sizes

  /// Sizes and angles from JS that are not finite, or too large to allocate, throw instead of trapping, and a huge
  /// but finite angle still rotates.
  private func runNonFiniteImageSizeChecks() {
    let script = """
      (() => {
        const ImageFactory = NitroModulesProxy.getHybridClass('renderer.ImageFactory')
        const blank = ImageFactory.createBlankImage(4, 4, true, undefined)
        const outcome = (run) => {
          try {
            run()
            return 'returned'
          } catch (error) {
            return 'threw'
          }
        }
        return JSON.stringify({
          blankInfinity: outcome(() => ImageFactory.createBlankImage(Infinity, 4, true, undefined)),
          blankNaN: outcome(() => ImageFactory.createBlankImage(NaN, 4, true, undefined)),
          resizeNaN: outcome(() => blank.resize(NaN, 4)),
          resizeHuge: outcome(() => blank.resize(1e30, 4)),
          rotateNaN: outcome(() => blank.rotate(NaN)),
          rotateHuge: outcome(() => blank.rotate(1e308)),
          renderIntoInfinity: outcome(() => blank.renderInto(blank, 0, 0, Infinity, 4)),
          rawInfinity: outcome(() => ImageFactory.loadFromRawPixelData({
            buffer: new ArrayBuffer(16), width: Infinity, height: 1, pixelFormat: 'RGBA',
          })),
        })
      })()
      """
    let result = evalJSONStrings(script) ?? [:]
    record(
      "imageFixes.nonFiniteSizesThrow",
      // 1e308 degrees is finite: it must return an image rather than trap or throw.
      passed: result.count == 8 && result["rotateHuge"] == "returned"
        && result.filter { $0.key != "rotateHuge" }.values.allSatisfy { $0 == "threw" },
      detail: "\(result.sorted { $0.key < $1.key })"
    )
  }

  // MARK: - Missing resources

  /// `loadFromResourcesAsync` reports a missing resource by rejecting its promise, like iOS, rather than throwing.
  private func runMissingResourceRejectionCheck() async {
    let started = evalJS(
      """
      (() => {
        const ImageFactory = NitroModulesProxy.getHybridClass('renderer.ImageFactory')
        const state = {}
        globalThis.__nitroMissingResource = state
        try {
          ImageFactory.loadFromResourcesAsync('NitroMissingResource_XYZ').then(
            () => { state.outcome = 'resolved' },
            () => { state.outcome = 'rejected' }
          )
        } catch (error) {
          state.outcome = 'threw'
        }
        return 'ok'
      })()
      """
    )
    var outcome = "none"
    for _ in 0 ..< 100 where started == "ok" {
      if let value = evalJSONStrings("JSON.stringify(globalThis.__nitroMissingResource)")?["outcome"] {
        outcome = value
        break
      }
      await sleepMs(10)
    }
    _ = evalJS("globalThis.__nitroMissingResource = undefined; 'ok'")
    record("imageFixes.missingResourceRejects", passed: outcome == "rejected", detail: "outcome=\(outcome)")
  }

  // MARK: - EXIF orientation

  /// A 40x20 JPEG tagged with EXIF orientation 6 (rotate 90 degrees clockwise) loads as 20x40 from a file,
  /// from encoded bytes, and through an `ImageLoader` without a view (full-size decode).
  private func runImageOrientationChecks() async {
    let path = FileManager.default.temporaryDirectory.appendingPathComponent("nitro-exif-orientation-6.jpg").path
    guard let bytes = writeOrientedJPEG(to: path) else {
      record("imageFixes.exifOrientation", passed: false, detail: "Could not write the test JPEG")
      return
    }
    let hex = bytes.map { String(format: "%02x", $0) }.joined()
    let started = evalJS(
      """
      (() => {
        const ImageFactory = NitroModulesProxy.getHybridClass('renderer.ImageFactory')
        const ImageLoader = NitroModulesProxy.getHybridClass('renderer.ImageLoader')
        const hex = '\(hex)'
        const bytes = new Uint8Array(hex.length / 2)
        for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16)
        const size = (image) => `${image.width}x${image.height}`
        const state = { file: size(ImageFactory.loadFromFile('\(path)')), encoded: size(ImageFactory.loadFromEncodedImageData(bytes.buffer)) }
        globalThis.__nitroExifResult = state
        new ImageLoader(async () => bytes.buffer).loadImage().then(
          (image) => { state.loader = size(image) },
          (error) => { state.loader = `error ${error}` }
        )
        return 'ok'
      })()
      """
    )
    var result: [String: String] = [:]
    for _ in 0 ..< 100 {
      result = evalJSONStrings("JSON.stringify(globalThis.__nitroExifResult)") ?? [:]
      if result["loader"] != nil { break }
      await sleepMs(20)
    }
    _ = evalJS("globalThis.__nitroExifResult = undefined; 'ok'")
    try? FileManager.default.removeItem(atPath: path)
    record(
      "imageFixes.exifOrientation",
      passed: started == "ok" && result["file"] == "20x40" && result["encoded"] == "20x40" && result["loader"] == "20x40",
      detail: "expected 20x40 everywhere, got \(result)"
    )
  }

  // MARK: - CMYK

  /// The pixels of a CMYK JPEG come out as RGB, as their `pixelFormat` says.
  private func runCMYKPixelDataCheck() {
    let name = "imageFixes.cmykPixelData"
    let path = FileManager.default.temporaryDirectory.appendingPathComponent("nitro-cmyk.jpg").path
    guard writeCMYKJPEG(to: path) else {
      record(name, passed: false, detail: "Could not write the test JPEG")
      return
    }
    defer { try? FileManager.default.removeItem(atPath: path) }
    let result = evalJSONStrings("""
      (() => {
        const data = NitroModulesProxy.getHybridClass('renderer.ImageFactory').loadFromFile('\(path)').toRawPixelData()
        const bytes = new Uint8Array(data.buffer)
        return JSON.stringify({
          format: data.pixelFormat,
          bytesPerPixel: String(bytes.length / (data.width * data.height)),
          first: Array.from(bytes.slice(0, 4)).join(','),
        })
      })()
      """) ?? [:]
    let format = result["format"] ?? ""
    let first = (result["first"] ?? "").split(separator: ",").compactMap { Int($0) }
    let channels = Dictionary(uniqueKeysWithValues: zip(format, first))
    let isRed = (channels["R"] ?? 0) > 200 && (channels["G"] ?? 255) < 80 && (channels["B"] ?? 255) < 80
    record(name, passed: isRed && result["bytesPerPixel"] == String(format.count), detail: "\(result.sorted { $0.key < $1.key })")
  }

  /// A solid red 16x16 JPEG with CMYK pixels.
  private func writeCMYKJPEG(to path: String) -> Bool {
    guard let context = CGContext(
      data: nil, width: 16, height: 16, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceCMYK(),
      bitmapInfo: CGImageAlphaInfo.none.rawValue
    ) else { return false }
    context.setFillColor(cyan: 0, magenta: 1, yellow: 1, black: 0, alpha: 1)
    context.fill(CGRect(x: 0, y: 0, width: 16, height: 16))
    guard let image = context.makeImage(),
          let destination = CGImageDestinationCreateWithURL(
            URL(fileURLWithPath: path) as CFURL, UTType.jpeg.identifier as CFString, 1, nil
          ) else { return false }
    CGImageDestinationAddImage(destination, image, nil)
    return CGImageDestinationFinalize(destination)
  }

  // MARK: - Untinted symbols follow the appearance

  /// An untinted template symbol draws in the label color: dark in Light Mode, light in Dark Mode. Like
  /// `UIImageView`, an image that is neither labelled nor tappable is not an accessibility element, and a symbol's
  /// description is AppKit's localized one, never its raw name.
  private func runUntintedSymbolAppearanceChecks(window: NSWindow, contentView: NSView) async {
    guard let symbolView = imageView(captioned: "untinted symbol", in: contentView) else {
      record("imageFixes.untintedSymbol.appearance", passed: false, detail: "Could not find the untinted symbol")
      return
    }
    let label = symbolView.accessibilityLabel()
    record(
      "imageFixes.untintedSymbol.notAccessibilityElement",
      passed: !symbolView.isAccessibilityElement(),
      detail: "isAccessibilityElement=\(symbolView.isAccessibilityElement()) label=\(label ?? "nil")"
    )
    record(
      "imageFixes.untintedSymbol.noRawNameDescription",
      passed: label.map { !$0.isEmpty && $0 != "star.fill" } ?? false,
      detail: "label=\(label ?? "nil")"
    )

    let previousAppearance = NSApp.appearance
    var luminance: [String: Double] = [:]
    for (name, appearance) in [("light", NSAppearance.Name.aqua), ("dark", NSAppearance.Name.darkAqua)] {
      NSApp.appearance = NSAppearance(named: appearance)
      await sleepMs(250)
      contentView.layoutSubtreeIfNeeded()
      window.displayIfNeeded()
      luminance[name] = displayedLuminance(of: symbolView) ?? -1
    }
    NSApp.appearance = previousAppearance
    await sleepMs(150)
    let light = luminance["light"] ?? -1
    let dark = luminance["dark"] ?? -1
    record(
      "imageFixes.untintedSymbol.appearance",
      passed: light >= 0 && light < 0.4 && dark > 0.6,
      detail: String(format: "glyph luminance light=%.2f dark=%.2f", light, dark)
    )
  }

  // MARK: - Decode timing

  /// Shows a 6000x4500 JPEG through an `ImageLoader`, view-sized and original-size, and checks that the main thread
  /// stays free while it decodes; decoding it on the main thread blocks for well over 100 ms. Then checks that with
  /// `decodeOnLoad` a full-size `loadImage()` decodes before it resolves, off the main thread, both for encoded bytes
  /// and for an `Image` loaded from a file.
  ///
  /// Nothing here compares wall-clock durations: a busy machine, or a main thread held up by something else,
  /// stretches those at random. The checks count what got done meanwhile instead, which such delays only shrink:
  /// - how many other blocks the main queue ran while the image decoded, against how many it runs when idle in
  ///   the same conditions: a few percent when the decode holds the main thread, about as many when it does not,
  /// - how many loads without `decodeOnLoad` finished while two with it ran back to back: about two when nothing
  ///   is decoded up front, dozens or hundreds when it is,
  /// and they bound the main thread's CPU time, which stands still while the thread waits or another process has
  /// the core.
  private func runImageDecodeTimingChecks(window: NSWindow, contentView: NSView) async {
    let path = FileManager.default.temporaryDirectory.appendingPathComponent("nitro-decode-timing.jpg").path
    guard writeNoiseJPEG(width: 6000, height: 4500, to: path) else {
      record("imageFixes.decodeTiming", passed: false, detail: "Could not write the test JPEG")
      return
    }
    defer { try? FileManager.default.removeItem(atPath: path) }
    // Each measurement gets up to three attempts. Work left over from earlier checks can land in one of them, and
    // a main thread held up for most of a decode leaves little room for anything else; a decode on the main thread,
    // or none before the load resolves, shows in every attempt.
    let attempts = 3
    let prepared = evalJS("globalThis.__nitroImageBridge.prepare('\(path)')") ?? "nil"
    var loads = await raceFullSizeLoads(imagePath: nil)
    for _ in 1 ..< attempts where !loads.decodesUpFront {
      loads = await raceFullSizeLoads(imagePath: nil)
    }
    var imageLoads = await raceFullSizeLoads(imagePath: path)
    for _ in 1 ..< attempts where !imageLoads.decodesUpFront {
      imageLoads = await raceFullSizeLoads(imagePath: path)
    }
    var lines: [String] = ["prepare=\(prepared)"]
    var viewDecodesOffMain = false
    var shown: [String: Bool] = [:]
    for (name, decodeSize) in [("view", "view"), ("original", "original")] {
      for attempt in 1 ... (name == "view" ? attempts : 1) {
        _ = evalJS("globalThis.__nitroImageBridge.hide(); 'ok'")
        let hidden = await waitUntil { self.imageView(captioned: "timed JPEG", in: contentView) == nil }
        let mainQueue = MainQueueTurnCounter()
        // The first stretch includes `show()` itself; later ones exclude the view lookup below.
        let start = CACurrentMediaTime()
        var before = Self.mainThreadCPUSeconds()
        _ = evalJS("globalThis.__nitroImageBridge.show('\(decodeSize)', true); 'ok'")
        var longestBurst = 0.0
        var requested: (at: Double, turns: Int)?
        var loaded: (seconds: Double, turns: Int)?
        var turnsWhenShown = 0
        var shownAt: Double?
        var settleUntil = start + 8
        while CACurrentMediaTime() < settleUntil {
          await sleepMs(1)
          longestBurst = max(longestBurst, Self.mainThreadCPUSeconds() - before)
          defer { before = Self.mainThreadCPUSeconds() }
          guard shownAt == nil, let view = imageView(captioned: "timed JPEG", in: contentView) else { continue }
          // The view asks its loader for the image once it has a size.
          if requested == nil, view.bounds.width > 0, view.bounds.height > 0 {
            requested = (CACurrentMediaTime(), mainQueue.turns)
          }
          if collectLayers(view.layer).contains(where: { $0.contents != nil }) {
            shownAt = CACurrentMediaTime()
            turnsWhenShown = mainQueue.turns
            loaded = requested.map { (CACurrentMediaTime() - $0.at, mainQueue.turns - $0.turns) }
            // Keep sampling: Core Animation decodes lazy images when it commits the frame.
            settleUntil = CACurrentMediaTime() + 0.5
          }
        }
        mainQueue.stop()
        // The pace the main queue kept once the image was up and nothing else was going on, which a busy machine
        // or a held-up main thread slows as much as it slowed the queue during the load.
        var share = 0.0
        if let loaded, loaded.seconds > 0, let shownAt, mainQueue.turns > turnsWhenShown {
          let idlePace = Double(mainQueue.turns - turnsWhenShown) / (CACurrentMediaTime() - shownAt)
          share = Double(loaded.turns) / (idlePace * loaded.seconds)
        }
        let burstMs = longestBurst * 1000
        shown[name] = hidden && shownAt != nil
        let shownMs = shownAt.map { String(format: "%.0f", ($0 - start) * 1000) } ?? "never"
        lines.append(String(
          format: "%@ (attempt %d): shown after %@ ms, main queue ran %d other blocks while it loaded (%.2f of its idle pace), longest main-thread burst %.1f ms CPU%@",
          name, attempt, shownMs, loaded?.turns ?? 0, share, burstMs, hidden ? "" : ", previous image never left"
        ))
        // Core Animation copies an original-size bitmap on the main thread when it commits the layer, decoded or
        // not, so only the view-sized image has to leave the main thread alone.
        guard name == "view" else { continue }
        viewDecodesOffMain = shown[name] == true && share >= Self.minimumMainQueueShare && burstMs < 40
        if viewDecodesOffMain { break }
      }
    }
    _ = evalJS("globalThis.__nitroImageBridge.hide(); 'ok'")
    for (name, race) in [("bytes", loads), ("Image", imageLoads)] {
      lines.append(String(
        format: "full-size loadImage of %@: %d of %d loads without decodeOnLoad finished while 2 with it ran (%@ ms), longest main-thread burst %.1f ms CPU",
        name, race.lazyLoadsFinished, FullSizeLoadRace.minimumLazyLoads,
        race.decodeOnLoadWallMs.map(String.init).joined(separator: ", "), race.longestMainBurstMs
      ))
    }
    let detail = lines.joined(separator: "; ")
    print("NITRO_IMAGE_DECODE_TIMING: \(detail)")
    record("imageFixes.decodeTiming.viewSized", passed: viewDecodesOffMain, detail: detail)
    record(
      "imageFixes.decodeTiming.originalDecodeOnLoad",
      passed: shown["original"] == true && loads.decodesUpFront,
      detail: detail
    )
    record("imageFixes.decodeTiming.imageSourceDecodeOnLoad", passed: imageLoads.decodesUpFront, detail: detail)
  }

  /// How much of its idle pace the main queue must keep between an image view asking for its image and showing
  /// it. A decode that holds the main thread, working or waiting, leaves the queue a few milliseconds before it
  /// starts, a few percent of the pace; a decode elsewhere leaves it about all of it.
  private static let minimumMainQueueShare = 0.2

  /// Counts blocks the main queue runs, by re-enqueueing one as fast as the queue takes it. The count only grows
  /// while the main thread is free, however long it is held up in between.
  @MainActor
  private final class MainQueueTurnCounter {
    private(set) var turns = 0
    private var running = true

    init() {
      turn()
    }

    func stop() {
      running = false
    }

    private func turn() {
      guard running else { return }
      turns += 1
      DispatchQueue.main.async { self.turn() }
    }
  }

  /// Two full-size `loadImage()` calls with `decodeOnLoad`, one after the other, raced against loads without it.
  private struct FullSizeLoadRace {
    /// Both loads with `decodeOnLoad` resolved.
    var completed = false
    /// Loads without `decodeOnLoad` that resolved before the second load with it did, up to `minimumLazyLoads`.
    var lazyLoadsFinished = 0
    /// What JS measured for the loads with `decodeOnLoad` using `Date.now()`, for the report only.
    var decodeOnLoadWallMs: [Int] = []
    /// The longest stretch of CPU time the main thread spent between two turns of its queue during the race.
    var longestMainBurstMs = 0.0

    /// Without a decode up front both kinds of load do the same work, so about two of one finish during two of
    /// the other, and a decode on the main thread keeps the others from finishing as well. Decoded elsewhere, it
    /// leaves time for hundreds, and still for dozens when the main thread is held up most of the time. The race
    /// stops counting here: every load holds a copy of the image file, and hundreds of them use up the JS heap.
    static let minimumLazyLoads = 5

    var decodesUpFront: Bool {
      completed && lazyLoadsFinished >= Self.minimumLazyLoads && longestMainBurstMs < 40
    }
  }

  /// CPU time the calling thread has used. It stands still while the thread sleeps, waits or is preempted.
  private static func mainThreadCPUSeconds() -> Double {
    Double(clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)) / 1_000_000_000
  }

  /// Runs two full-size `loadImage()` calls with `decodeOnLoad` back to back and counts the loads without it that
  /// finish meanwhile, up to `minimumLazyLoads`. Loads the prepared bytes, or an `Image` loaded from `imagePath`
  /// before the race starts.
  private func raceFullSizeLoads(imagePath: String?) async -> FullSizeLoadRace {
    if let imagePath {
      _ = evalJS("globalThis.__nitroImageBridge.prepareImages('\(imagePath)'); 'ok'")
    }
    let fromImage = imagePath != nil
    var race = FullSizeLoadRace()
    var before = Self.mainThreadCPUSeconds()
    // `timeLoad` reports -1 when nothing was prepared to load.
    let started = evalJS(
      """
      (() => {
        const bridge = globalThis.__nitroImageBridge
        const state = { decodeOnLoad: [], lazy: 0, racing: true, lazyStopped: false }
        globalThis.__nitroLoadRace = state
        const load = async (decodeOnLoad) => {
          const ms = await bridge.timeLoad(decodeOnLoad, \(fromImage))
          if (ms < 0) throw new Error('nothing prepared to load')
          return ms
        }
        const failed = (error) => { state.error = String(error); state.racing = false }
        const decoding = async () => {
          for (let i = 0; i < 2; i += 1) state.decodeOnLoad.push(await load(true))
          state.racing = false
        }
        const lazy = async () => {
          while (state.racing && state.lazy < \(FullSizeLoadRace.minimumLazyLoads)) {
            await load(false)
            if (state.racing) state.lazy += 1
          }
        }
        decoding().catch(failed)
        lazy().catch(failed).then(() => { state.lazyStopped = true })
        return 'ok'
      })()
      """
    )
    defer { _ = evalJS("globalThis.__nitroLoadRace = undefined; 'ok'") }
    let deadline = CACurrentMediaTime() + 10
    while started == "ok", CACurrentMediaTime() < deadline {
      await sleepMs(1)
      race.longestMainBurstMs = max(race.longestMainBurstMs, (Self.mainThreadCPUSeconds() - before) * 1000)
      defer { before = Self.mainThreadCPUSeconds() }
      guard let raw = evalJS("JSON.stringify(globalThis.__nitroLoadRace)"),
            let data = raw.data(using: .utf8),
            let parsed = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
      // Wait for the last load without `decodeOnLoad` too, so it does not run into the next measurement.
      guard parsed["racing"] as? Bool == false, parsed["lazyStopped"] as? Bool == true else { continue }
      race.decodeOnLoadWallMs = parsed["decodeOnLoad"] as? [Int] ?? []
      race.lazyLoadsFinished = parsed["lazy"] as? Int ?? 0
      race.completed = parsed["error"] == nil && race.decodeOnLoadWallMs.count == 2
      break
    }
    return race
  }

  // MARK: - Liquid Glass

  /// With `animated` and 1.5 s fades, the primary glass card fades out when switched to `none` even if another prop
  /// changes halfway, fades back in behind content that stays visible above it, survives being switched back mid
  /// fade-out, and is removed at once when animation is turned off mid fade.
  private func runGlassEffectFadeChecks(window: NSWindow, contentView: NSView) async {
    guard #available(macOS 26.0, *) else { return }
    guard await clickTab("Tab:Glass", in: window, contentView: contentView) else { return }
    await sleepMs(200)
    guard evalJS("String(globalThis.__nitroGlassBridge.isSupported())") == "true" else { return }
    let reduceMotion = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    let glassViews = { self.allSubviews(in: contentView).compactMap { $0 as? NSGlassEffectView } }
    let isFading = { (glass: NSGlassEffectView) -> Bool in
      let opacity = glass.layer?.presentation()?.opacity ?? 1
      return opacity < 0.99 || glass.layer?.animationKeys()?.contains(where: { $0.lowercased().contains("fade") || $0 == "opacity" }) == true
    }
    let cardTitle = { self.findTextView(in: contentView, prefix: "Primary Glass Card") }
    let titleInsideGlass = { () -> Bool in
      var ancestor = cardTitle()?.superview
      while let view = ancestor {
        if view is NSGlassEffectView { return true }
        ancestor = view.superview
      }
      return false
    }
    let bridge = "globalThis.__nitroGlassBridge"
    var steps: [String] = []
    var ok = true
    func expect(_ name: String, _ condition: Bool) {
      steps.append("\(name)=\(condition)")
      if !condition { ok = false }
    }
    func setEffect(_ effect: String) async {
      _ = evalJS("\(bridge).setEffect('\(effect)'); 'ok'")
      expect("rendered:\(effect)", await waitForText("Effect: \(effect)", in: contentView))
    }

    let initialCount = glassViews().count
    expect("initialCount2", initialCount == 2)
    _ = evalJS("\(bridge).setAnimated(true, 1500); 'ok'")
    await sleepMs(100)

    if reduceMotion {
      await setEffect("none")
      expect("removedAtOnce", glassViews().count == 1)
      await setEffect("regular")
      expect("backAtOnce", glassViews().count == 2 && titleInsideGlass())
    } else {
      // Fade-out, with another prop changing while it runs.
      await setEffect("none")
      await sleepMs(200)
      _ = evalJS("\(bridge).setTint('#ef444444'); 'ok'")
      await sleepMs(150)
      expect("fadeOutSurvivesTint", glassViews().count == 2)
      await sleepMs(1700)
      expect("fadeOutRemoves", glassViews().count == 1)

      // Fade-in keeps the content above the glass until it ends.
      await setEffect("regular")
      await sleepMs(150)
      expect("fadingIn", glassViews().first.map(isFading) ?? false)
      expect("contentAboveGlassWhileFadingIn", cardTitle() != nil && !titleInsideGlass())
      await sleepMs(1800)
      expect("fadeInOpaque", (glassViews().first?.layer?.presentation()?.opacity ?? -1) > 0.99)
      expect("contentInGlassAfterFadeIn", titleInsideGlass())

      // Reversal: back to glass halfway through a fade-out; the old fade's completion must not remove it.
      await setEffect("none")
      await sleepMs(500)
      await setEffect("regular")
      await sleepMs(1800)
      expect("reversalKeepsGlass", glassViews().count == 2)
      expect("reversalOpaque", (glassViews().first?.layer?.presentation()?.opacity ?? -1) > 0.99)
      expect("contentInGlassAfterReversal", titleInsideGlass())

      // Snap: turning animation off and changing a prop mid fade-out removes the glass at once.
      await setEffect("none")
      await sleepMs(300)
      _ = evalJS("\(bridge).setAnimated(false); 'ok'")
      await sleepMs(100)
      _ = evalJS("\(bridge).setTint('#22c55e44'); 'ok'")
      await sleepMs(150)
      expect("snapRemovesGlass", glassViews().count == 1 && cardTitle() != nil && !titleInsideGlass())
      await setEffect("regular")
      await sleepMs(100)
      expect("snapBack", glassViews().count == 2 && titleInsideGlass())
    }

    _ = evalJS("\(bridge).setTint('#3b82f644'); \(bridge).setAnimated(false); 'ok'")
    await sleepMs(100)
    record("imageFixes.glass.noneFades", passed: ok, detail: "reduceMotion=\(reduceMotion) " + steps.joined(separator: " "))
  }

  /// A glass view keeps the scale it reports and draws after its opacity goes to 0 and back, and setting the scale
  /// back to 1 resets what it draws. On iOS, glass reset its layer's transform when its alpha returned from 0.
  private func runGlassTransformAfterOpacityChecks(window: NSWindow, contentView: NSView) async {
    guard #available(macOS 26.0, *) else { return }
    guard await clickTab("Tab:Glass", in: window, contentView: contentView) else { return }
    await sleepMs(100)
    guard evalJS("String(globalThis.__nitroGlassBridge.isSupported())") == "true" else { return }
    let bridge = "globalThis.__nitroGlassBridge"
    // The orb's host view: the parent of the NSGlassEffectView that holds the orb's label.
    var ancestor = findTextView(in: contentView, prefix: "Glass Orb")?.superview
    while let view = ancestor, !(view is NSGlassEffectView) {
      ancestor = view.superview
    }
    guard let host = ancestor?.superview, let layer = host.layer else {
      record("imageFixes.glass.scaleAfterOpacity", passed: false, detail: "Glass Orb host view not found")
      return
    }
    let reportedScale = { Double(self.evalJS("String(\(bridge).getOrbScale())") ?? "") ?? -1 }

    _ = evalJS("\(bridge).setOrbScale(1.25); 'ok'")
    await sleepMs(50)
    _ = evalJS("\(bridge).setOrbOpacity(0); 'ok'")
    await sleepMs(100)
    _ = evalJS("\(bridge).setOrbOpacity(1); 'ok'")
    await sleepMs(100)
    let scaledReport = reportedScale()
    let scaledDrawn = Double(layer.transform.m11)
    let alpha = Double(host.alphaValue)

    _ = evalJS("\(bridge).setOrbScale(1); 'ok'")
    await sleepMs(50)
    let resetReport = reportedScale()
    let resetIdentity = CATransform3DIsIdentity(layer.transform)

    record(
      "imageFixes.glass.scaleAfterOpacity",
      passed: abs(scaledReport - 1.25) < 0.001 && abs(scaledDrawn - 1.25) < 0.001 && alpha == 1
        && abs(resetReport - 1) < 0.001 && resetIdentity,
      detail: "scaled report=\(scaledReport) drawn=\(scaledDrawn) alpha=\(alpha) | reset report=\(resetReport) identity=\(resetIdentity)"
    )
  }

  private func waitForText(_ text: String, in contentView: NSView) async -> Bool {
    for _ in 0 ..< 100 {
      if findText(in: contentView, prefix: text) != nil { return true }
      await sleepMs(5)
    }
    return false
  }

  // MARK: - Helpers

  private func evalJSONStrings(_ script: String) -> [String: String]? {
    guard let raw = evalJS(script), let data = raw.data(using: .utf8) else { return nil }
    return try? JSONSerialization.jsonObject(with: data) as? [String: String]
  }

  private func imageView(captioned caption: String, in contentView: NSView) -> NitroImageView? {
    guard let column = findViewContainingText(in: contentView, exact: caption) else { return nil }
    return allSubviews(in: column).lazy.compactMap { $0 as? NitroImageView }.first
  }

  /// Mean luminance of the opaque pixels of the bitmap an image view displays.
  private func displayedLuminance(of view: NSView) -> Double? {
    let contents = collectLayers(view.layer).compactMap { layer -> CGImage? in
      guard let contents = layer.contents, CFGetTypeID(contents as CFTypeRef) == CGImage.typeID else { return nil }
      return (contents as! CGImage)
    }
    guard let image = contents.first else { return nil }
    let width = image.width
    let height = image.height
    var pixels = [UInt8](repeating: 0, count: width * height * 4)
    let drawn = pixels.withUnsafeMutableBytes { buffer -> Bool in
      guard let context = CGContext(
        data: buffer.baseAddress,
        width: width,
        height: height,
        bitsPerComponent: 8,
        bytesPerRow: width * 4,
        space: CGColorSpace(name: CGColorSpace.sRGB)!,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
      ) else { return false }
      context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
      return true
    }
    guard drawn else { return nil }
    var total = 0.0
    var count = 0
    for offset in stride(from: 0, to: pixels.count, by: 4) where pixels[offset + 3] > 200 {
      let alpha = Double(pixels[offset + 3])
      let r = Double(pixels[offset]) / alpha
      let g = Double(pixels[offset + 1]) / alpha
      let b = Double(pixels[offset + 2]) / alpha
      total += 0.2126 * r + 0.7152 * g + 0.0722 * b
      count += 1
    }
    return count > 0 ? total / Double(count) : nil
  }

  private func makeSolidImage(width: Int, height: Int, color: NSColor) -> CGImage? {
    guard let context = CGContext(
      data: nil,
      width: width,
      height: height,
      bitsPerComponent: 8,
      bytesPerRow: width * 4,
      space: CGColorSpace(name: CGColorSpace.sRGB)!,
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return nil }
    context.setFillColor(color.cgColor)
    context.fill(CGRect(x: 0, y: 0, width: width, height: height))
    return context.makeImage()
  }

  private func writeOrientedJPEG(to path: String) -> Data? {
    guard let image = makeSolidImage(width: 40, height: 20, color: NSColor.systemBlue) else { return nil }
    let data = NSMutableData()
    guard let destination = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil) else {
      return nil
    }
    CGImageDestinationAddImage(destination, image, [kCGImagePropertyOrientation: 6] as CFDictionary)
    guard CGImageDestinationFinalize(destination) else { return nil }
    do {
      try (data as Data).write(to: URL(fileURLWithPath: path))
    } catch {
      return nil
    }
    return data as Data
  }

  private func writeNoiseJPEG(width: Int, height: Int, to path: String) -> Bool {
    guard let context = CGContext(
      data: nil,
      width: width,
      height: height,
      bitsPerComponent: 8,
      bytesPerRow: width * 4,
      space: CGColorSpace(name: CGColorSpace.sRGB)!,
      bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
    ), let pixels = context.data else { return false }
    arc4random_buf(pixels, width * height * 4)
    guard let image = context.makeImage(),
          let destination = CGImageDestinationCreateWithURL(
            URL(fileURLWithPath: path) as CFURL,
            UTType.jpeg.identifier as CFString,
            1,
            nil
          ) else { return false }
    CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: 0.9] as CFDictionary)
    return CGImageDestinationFinalize(destination)
  }
}
