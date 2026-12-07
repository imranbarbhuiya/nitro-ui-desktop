import AppKit
import Foundation
import ImageIO
import NitroUIRenderer
import QuartzCore
import UniformTypeIdentifiers

extension SelfTestRunner {
  /// Image pipeline, Liquid Glass and `Linking` regressions.
  func runImageFixesChecks(window: NSWindow, contentView: NSView) async {
    runLinkingSchemeChecks()
    runImageTransformPointSizeChecks()
    runNonFiniteImageSizeChecks()
    await runImageOrientationChecks()
    guard await clickTab("Tab:Images", in: window, contentView: contentView) else { return }
    await sleepMs(250)
    await runUntintedSymbolAppearanceChecks(window: window, contentView: contentView)
    await runImageDecodeTimingChecks(window: window, contentView: contentView)
    await runGlassEffectFadeChecks(window: window, contentView: contentView)
  }

  // MARK: - Linking

  /// `Linking.openURL` refuses `file:` URLs and scheme-less strings before anything is handed to Launch Services.
  private func runLinkingSchemeChecks() {
    let script = """
      (() => {
        const Linking = NitroModulesProxy.getHybridClass('core.Linking')
        const attempt = (url) => {
          try {
            Linking.openURL(url).catch(() => {})
            return 'opened'
          } catch (error) {
            return String(error && error.message ? error.message : error)
          }
        }
        return JSON.stringify({
          file: attempt('file:///nitro-missing/run.command'),
          upperFile: attempt('FILE:///nitro-missing/run.command'),
          relative: attempt('example.com/path'),
          absolutePath: attempt('/tmp/notes.txt'),
        })
      })()
      """
    guard let result = evalJSONStrings(script) else {
      record("imageFixes.linking.rejectsUnsafeInput", passed: false, detail: "evalJS returned no result")
      return
    }
    let file = result["file"] ?? ""
    let upperFile = result["upperFile"] ?? ""
    let relative = result["relative"] ?? ""
    let absolutePath = result["absolutePath"] ?? ""
    record(
      "imageFixes.linking.rejectsUnsafeInput",
      passed: file.contains("DesktopShell.openPath") && upperFile.contains("DesktopShell.openPath")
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

  /// Sizes and angles from JS that are not finite, or too large to allocate, throw instead of trapping.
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
      passed: result.count == 7 && result.values.allSatisfy { $0 == "threw" },
      detail: "\(result.sorted { $0.key < $1.key })"
    )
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

  // MARK: - Untinted symbols follow the appearance

  /// An untinted template symbol draws in the label color: dark in Light Mode, light in Dark Mode. Like
  /// `UIImageView`, an image that is neither labelled nor tappable is not an accessibility element, and a symbol's
  /// description is AppKit's localized one, never its raw name.
  private func runUntintedSymbolAppearanceChecks(window: NSWindow, contentView: NSView) async {
    guard let symbolView = imageView(captioned: "untinted symbol", in: contentView) else {
      record("imageFixes.untintedSymbol.appearance", passed: false, detail: "Could not find the untinted symbol")
      return
    }
    let label = symbolView.accessibilityLabel() ?? "nil"
    record(
      "imageFixes.untintedSymbol.notAccessibilityElement",
      passed: !symbolView.isAccessibilityElement(),
      detail: "isAccessibilityElement=\(symbolView.isAccessibilityElement()) label=\(label)"
    )
    record(
      "imageFixes.untintedSymbol.noRawNameDescription",
      passed: label != "star.fill",
      detail: "label=\(label)"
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

  /// Shows a 6000x4500 JPEG through an `ImageLoader` and measures how long the main thread stays blocked until it
  /// appears, view-sized and original-size; decoding it on the main thread costs well over 100 ms. Then checks that
  /// with `decodeOnLoad` a full-size `loadImage()` decodes before it resolves, without blocking the main thread.
  private func runImageDecodeTimingChecks(window: NSWindow, contentView: NSView) async {
    let path = FileManager.default.temporaryDirectory.appendingPathComponent("nitro-decode-timing.jpg").path
    guard writeNoiseJPEG(width: 6000, height: 4500, to: path) else {
      record("imageFixes.decodeTiming", passed: false, detail: "Could not write the test JPEG")
      return
    }
    let prepared = evalJS("globalThis.__nitroImageBridge.prepare('\(path)')") ?? "nil"
    try? FileManager.default.removeItem(atPath: path)
    let loads = await timeFullSizeLoads()
    var lines: [String] = ["prepare=\(prepared)"]
    var stalls: [String: Double] = [:]
    var shown: [String: Bool] = [:]
    for (name, decodeSize) in [("view", "view"), ("original", "original")] {
      _ = evalJS("globalThis.__nitroImageBridge.hide(); 'ok'")
      await sleepMs(200)
      let start = CACurrentMediaTime()
      _ = evalJS("globalThis.__nitroImageBridge.show('\(decodeSize)', true); 'ok'")
      var longestStall = 0.0
      var shownAt: Double?
      var settleUntil = start + 8
      while CACurrentMediaTime() < settleUntil {
        let before = CACurrentMediaTime()
        await sleepMs(1)
        longestStall = max(longestStall, CACurrentMediaTime() - before - 0.001)
        if shownAt == nil,
           let view = imageView(captioned: "timed JPEG", in: contentView),
           collectLayers(view.layer).contains(where: { $0.contents != nil }) {
          shownAt = CACurrentMediaTime()
          // Keep sampling: Core Animation decodes lazy images when it commits the frame.
          settleUntil = CACurrentMediaTime() + 0.5
        }
      }
      stalls[name] = longestStall * 1000
      shown[name] = shownAt != nil
      let shownMs = shownAt.map { String(format: "%.0f", ($0 - start) * 1000) } ?? "never"
      lines.append(String(format: "%@: shown after %@ ms, longest main-thread stall %.1f ms", name, shownMs, longestStall * 1000))
    }
    _ = evalJS("globalThis.__nitroImageBridge.hide(); 'ok'")
    lines.append(String(
      format: "full-size loadImage: decodeOnLoad=%d ms, without=%d ms, longest main-thread stall %.1f ms",
      loads.decodeOnLoadMs, loads.lazyMs, loads.longestStallMs
    ))
    let detail = lines.joined(separator: "; ")
    print("NITRO_IMAGE_DECODE_TIMING: \(detail)")
    record(
      "imageFixes.decodeTiming.viewSized",
      passed: shown["view"] == true && (stalls["view"] ?? .infinity) < 40,
      detail: detail
    )
    // Core Animation copies an original-size bitmap on the main thread when it commits the layer, decoded or not,
    // so the display stall cannot show `decodeOnLoad`. The load itself can: it pays for the decode, off main.
    record(
      "imageFixes.decodeTiming.originalDecodeOnLoad",
      passed: shown["original"] == true && loads.lazyMs >= 0 && loads.decodeOnLoadMs - loads.lazyMs > 30
        && loads.longestStallMs < 40,
      detail: detail
    )
  }

  /// How long a full-size `loadImage()` takes with and without `decodeOnLoad`, and the longest main-thread stall
  /// while both run.
  private func timeFullSizeLoads() async -> (decodeOnLoadMs: Int, lazyMs: Int, longestStallMs: Double) {
    let started = evalJS(
      """
      (() => {
        const bridge = globalThis.__nitroImageBridge
        const state = {}
        globalThis.__nitroLoadTimes = state
        bridge.timeLoad(true)
          .then((prepared) => { state.prepared = prepared; return bridge.timeLoad(false) })
          .then((lazy) => { state.lazy = lazy }, (error) => { state.error = String(error) })
        return 'ok'
      })()
      """
    )
    var times: [String: Int] = [:]
    var longestStall = 0.0
    let deadline = CACurrentMediaTime() + 10
    while started == "ok", CACurrentMediaTime() < deadline {
      let before = CACurrentMediaTime()
      await sleepMs(1)
      longestStall = max(longestStall, CACurrentMediaTime() - before - 0.001)
      guard let raw = evalJS("JSON.stringify(globalThis.__nitroLoadTimes)"),
            let data = raw.data(using: .utf8),
            let parsed = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
      if parsed["error"] != nil { break }
      if let prepared = parsed["prepared"] as? Int, let lazy = parsed["lazy"] as? Int {
        times = ["prepared": prepared, "lazy": lazy]
        break
      }
    }
    _ = evalJS("globalThis.__nitroLoadTimes = undefined; 'ok'")
    return (times["prepared"] ?? -1, times["lazy"] ?? -1, longestStall * 1000)
  }

  // MARK: - Liquid Glass

  /// With `animated`, switching the primary glass card to `none` fades the material out before removing it, even
  /// when another prop changes in the same update, and switching back fades a new one in behind content that stays
  /// visible above it. The fades run for 1.5 s so a slow render cannot miss them.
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
    let initialCount = glassViews().count
    _ = evalJS("globalThis.__nitroGlassBridge.setAnimated(true, 1500); 'ok'")
    await sleepMs(100)

    // `none` and a tint change in one update: the tint must not cut the fade-out short.
    _ = evalJS("globalThis.__nitroGlassBridge.setEffect('none'); globalThis.__nitroGlassBridge.setTint('#ef444444'); 'ok'")
    _ = await waitForText("Effect: none", in: contentView)
    await sleepMs(150)
    let countWhileFadingOut = glassViews().count
    await sleepMs(1800)
    let countAfterFadeOut = glassViews().count

    _ = evalJS("globalThis.__nitroGlassBridge.setEffect('regular'); 'ok'")
    _ = await waitForText("Effect: regular", in: contentView)
    await sleepMs(150)
    let fadingIn = glassViews().first.map(isFading) ?? false
    let countWhileFadingIn = glassViews().count
    let titleOutsideWhileFadingIn = cardTitle() != nil && !titleInsideGlass()
    await sleepMs(1800)
    let settledOpacity = glassViews().first?.layer?.presentation()?.opacity ?? -1
    let titleInsideAfterFadeIn = titleInsideGlass()

    _ = evalJS("globalThis.__nitroGlassBridge.setTint('#3b82f644'); globalThis.__nitroGlassBridge.setAnimated(false); 'ok'")
    await sleepMs(100)
    let detail = "reduceMotion=\(reduceMotion) initial=\(initialCount) fadingOut=\(countWhileFadingOut) "
      + "afterFadeOut=\(countAfterFadeOut) fadingIn=\(fadingIn) countFadingIn=\(countWhileFadingIn) "
      + "contentAboveGlassWhileFadingIn=\(titleOutsideWhileFadingIn) contentInGlassAfter=\(titleInsideAfterFadeIn) "
      + "settledOpacity=\(settledOpacity)"
    let passed: Bool
    if reduceMotion {
      passed = countWhileFadingOut == initialCount - 1 && countWhileFadingIn == initialCount && titleInsideAfterFadeIn
    } else {
      passed = initialCount == 2 && countWhileFadingOut == 2 && countAfterFadeOut == 1 && fadingIn
        && countWhileFadingIn == 2 && titleOutsideWhileFadingIn && titleInsideAfterFadeIn && settledOpacity > 0.99
    }
    record("imageFixes.glass.noneFades", passed: passed, detail: detail)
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
