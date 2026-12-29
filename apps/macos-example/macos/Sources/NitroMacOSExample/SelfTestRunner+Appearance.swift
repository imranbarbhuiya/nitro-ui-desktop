import AppKit
import Foundation
import NitroUIRenderer
import QuartzCore

/// A piece of text on screen whose contrast against what is drawn behind it gets measured.
private struct ReadabilityTarget {
  let label: String
  let view: NSView
  let rect: NSRect
}

private struct ReadabilityReport {
  var checked = 0
  var lines: [String] = []
  var unreadable: [String] = []
  var lowestRatio = Double.infinity
  var captureError: String?
}

/// What `NSGlassEffectContainerView` built for its glass views: one entry per SDF group it renders.
private struct GlassMergeState {
  let glassCount: Int
  let groupElementCounts: [Int]
  let groupSmoothness: [CGFloat]
  let gap: CGFloat

  /// Both glass views sit in one SDF group whose smoothing radius reaches across the gap between them.
  var isMerged: Bool {
    guard glassCount == 2, gap >= 0 else { return false }
    return zip(groupElementCounts, groupSmoothness).contains { count, smoothness in
      count >= 2 && smoothness >= gap
    }
  }

  var description: String {
    "glasses=\(glassCount) gap=\(gap) groups=\(groupElementCounts) smoothness=\(groupSmoothness)"
  }
}

extension SelfTestRunner {
  private static let readabilityTabs = [
    "Tab:Counter", "Tab:Transforms", "Tab:Scroll", "Tab:Inputs", "Tab:Images", "Tab:Visuals", "Tab:Gestures",
    "Tab:Windows", "Tab:Menus", "Tab:System", "Tab:Pointer", "Tab:List", "Tab:Glass", "Tab:Controls",
    "Tab:Split", "Tab:Parity", "Tab:Focus",
  ]

  /// Minimum contrast between a text element's background and its glyphs. Text the gallery draws on colored
  /// pills sits near 2.8:1; text drawn for the other appearance (light on light, dark on dark) measures 1.0-1.3:1.
  private static let minimumContrastRatio = 2.0

  // MARK: - Light & Dark readability

  /// Forces the app into Light and then Dark Mode, visits every tab, captures it in-process, and checks that
  /// every NitroUI label and native control title stands out from the pixels behind it.
  func runAppearanceReadabilityChecks(window: NSWindow, contentView: NSView) async {
    let previousAppearance = NSApp.appearance
    let previousSize = contentView.frame.size
    let captureDir = ProcessInfo.processInfo.environment["NITRO_MACOS_APPEARANCE_CAPTURE_DIR"]
      ?? "/tmp/nitro-macos-appearance"
    try? FileManager.default.createDirectory(atPath: captureDir, withIntermediateDirectories: true)

    window.setContentSize(NSSize(width: 900, height: 680))
    for (scheme, appearanceName) in [("light", NSAppearance.Name.aqua), ("dark", NSAppearance.Name.darkAqua)] {
      NSApp.appearance = NSAppearance(named: appearanceName)
      // The appearance change reaches JS through HybridAppearance's KVO listener; let React re-render.
      await sleepMs(250)
      for tab in Self.readabilityTabs {
        guard await clickTab(tab, in: window, contentView: contentView) else { continue }
        await sleepMs(350)
        contentView.layoutSubtreeIfNeeded()
        window.displayIfNeeded()
        CATransaction.flush()

        let slug = tab.replacingOccurrences(of: "Tab:", with: "").lowercased()
        let path = "\(captureDir)/\(slug)-\(scheme).png"
        let report = measureReadability(of: contentView, capturePath: path)
        let effective = contentView.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == appearanceName
        let lowest = report.lowestRatio.isFinite ? String(format: "%.2f", report.lowestRatio) : "n/a"
        record(
          "appearance.\(slug).\(scheme)",
          passed: effective && report.captureError == nil && report.checked > 0 && report.unreadable.isEmpty,
          detail: "effective=\(effective) checked=\(report.checked) lowest=\(lowest) "
            + "unreadable=\(report.unreadable) error=\(report.captureError ?? "none") capture=\(path)"
        )
      }
    }

    NSApp.appearance = previousAppearance
    await sleepMs(200)
    window.setContentSize(previousSize)
    _ = await clickTab("Tab:Counter", in: window, contentView: contentView)
  }

  private func measureReadability(of root: NSView, capturePath: String) -> ReadabilityReport {
    var report = ReadabilityReport()
    guard let rep = root.bitmapImageRepForCachingDisplay(in: root.bounds) else {
      report.captureError = "bitmapImageRepForCachingDisplay failed"
      return report
    }
    root.cacheDisplay(in: root.bounds, to: rep)
    guard let image = rep.cgImage, let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) else {
      report.captureError = "cgImage failed"
      return report
    }

    // Flatten onto the window background so transparent regions read as what the window shows there.
    let width = image.width
    let height = image.height
    var pixels = [UInt8](repeating: 0, count: width * height * 4)
    var windowBackground = CGColor(gray: 1, alpha: 1)
    root.effectiveAppearance.performAsCurrentDrawingAppearance {
      windowBackground = NSColor.windowBackgroundColor.usingColorSpace(.sRGB)?.cgColor ?? windowBackground
    }
    let flattened: CGImage? = pixels.withUnsafeMutableBytes { buffer in
      guard let context = CGContext(
        data: buffer.baseAddress,
        width: width,
        height: height,
        bitsPerComponent: 8,
        bytesPerRow: width * 4,
        space: colorSpace,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
      ) else { return nil }
      let full = CGRect(x: 0, y: 0, width: width, height: height)
      context.setFillColor(windowBackground)
      context.fill(full)
      context.draw(image, in: full)
      return context.makeImage()
    }
    guard let flattened else {
      report.captureError = "CGContext failed"
      return report
    }
    let png = NSBitmapImageRep(cgImage: flattened).representation(using: .png, properties: [:])
    if (try? png?.write(to: URL(fileURLWithPath: capturePath))) == nil {
      report.captureError = "failed to write \(capturePath)"
    }

    let linear: [Double] = (0 ..< 256).map { value in
      let c = Double(value) / 255
      return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
    }
    let scaleX = CGFloat(width) / root.bounds.width
    let scaleY = CGFloat(height) / root.bounds.height

    for target in readabilityTargets(in: root) {
      let rect = target.rect.intersection(root.bounds)
      // Bitmap rows run top to bottom.
      let top = root.isFlipped ? rect.minY : root.bounds.height - rect.maxY
      let x0 = max(0, Int((rect.minX * scaleX).rounded(.down)))
      let x1 = min(width, Int((rect.maxX * scaleX).rounded(.up)))
      let y0 = max(0, Int((top * scaleY).rounded(.down)))
      let y1 = min(height, Int(((top + rect.height) * scaleY).rounded(.up)))
      guard x1 - x0 >= 4, y1 - y0 >= 6 else { continue }

      var luminances: [Double] = []
      luminances.reserveCapacity((x1 - x0) * (y1 - y0))
      for y in y0 ..< y1 {
        let row = y * width * 4
        for x in x0 ..< x1 {
          let offset = row + x * 4
          luminances.append(
            0.2126 * linear[Int(pixels[offset])]
              + 0.7152 * linear[Int(pixels[offset + 1])]
              + 0.0722 * linear[Int(pixels[offset + 2])]
          )
        }
      }
      // The median pixel is the background; glyph cores are the extreme pixels on either side of it.
      luminances.sort()
      let last = Double(luminances.count - 1)
      let background = luminances[Int(last * 0.5)]
      let darkest = luminances[Int(last * 0.003)]
      let lightest = luminances[Int(last * 0.997)]
      func contrast(_ a: Double, _ b: Double) -> Double { (max(a, b) + 0.05) / (min(a, b) + 0.05) }
      let ratio = max(contrast(background, darkest), contrast(background, lightest))
      report.checked += 1
      report.lowestRatio = min(report.lowestRatio, ratio)
      let formatted = String(format: "%.2f", ratio)
      report.lines.append("\(formatted)\t\(type(of: target.view))\t\(NSStringFromRect(rect))\t\(target.label)")
      if ratio < Self.minimumContrastRatio {
        report.unreadable.append("\(target.label)=\(formatted)")
        report.lines.append("  covered by: " + Self.viewsDrawnAbove(target.view, in: root).joined(separator: "; "))
      }
    }
    let listing = report.lines.joined(separator: "\n")
    try? listing.write(toFile: (capturePath as NSString).deletingPathExtension + ".txt", atomically: true, encoding: .utf8)
    return report
  }

  /// Views later in drawing order than `view` whose frames overlap it, so a failing capture says what covers a label.
  private static func viewsDrawnAbove(_ view: NSView, in root: NSView) -> [String] {
    let target = view.convert(view.bounds, to: root)
    var found: [String] = []
    var passedTarget = false
    func visit(_ current: NSView) {
      if current === view {
        passedTarget = true
        return
      }
      if current.isHidden { return }
      let frame = current.convert(current.bounds, to: root)
      if passedTarget, frame.intersects(target), current !== root, !current.isDescendant(of: view),
         !view.isDescendant(of: current) {
        found.append("\(type(of: current)) \(NSStringFromRect(frame)) opaque=\(current.isOpaque)")
      }
      for subview in current.subviews { visit(subview) }
    }
    visit(root)
    return found.isEmpty ? ["nothing"] : Array(found.prefix(12))
  }

  /// NitroUI labels, native labels (outline rows), button titles, and segments that are on screen.
  /// Liquid Glass is skipped: `cacheDisplay` cannot render it, so text on glass has no real backdrop here.
  private func readabilityTargets(in root: NSView) -> [ReadabilityTarget] {
    var targets: [ReadabilityTarget] = []
    func visit(_ view: NSView) {
      if view.isHidden || view.alphaValue < 0.05 {
        return
      }
      if #available(macOS 26.0, *), view is NSGlassEffectView {
        return
      }
      if #available(macOS 26.0, *), let button = view as? NSButton, button.bezelStyle == .glass {
        // Same for the glass bezel: the capture drops it and leaves its white title on the page background.
        return
      }
      if let transformable = view as? any TransformableView, !transformable.nitroTransform.isIdentity {
        // Frames ignore NitroUI transforms, so a transformed subtree is not where its frames say it is.
        return
      }
      if let row = view as? NSTableRowView, row.isSelected {
        // The capture drops the source-list selection material and leaves a black pill behind the row's title.
        return
      }
      let visible = view.visibleRect
      if let segmented = view as? NSSegmentedControl {
        let count = segmented.segmentCount
        guard count > 0, !visible.isEmpty else { return }
        let widths = (0 ..< count).map { segmented.width(forSegment: $0) }
        let fixed = widths.allSatisfy { $0 > 0 }
        var x = segmented.bounds.minX
        for index in 0 ..< count {
          let segmentWidth = fixed ? widths[index] : segmented.bounds.width / CGFloat(count)
          let segmentRect = NSRect(x: x, y: segmented.bounds.minY, width: segmentWidth, height: segmented.bounds.height)
            .intersection(visible)
          x += segmentWidth
          let label = segmented.label(forSegment: index) ?? "segment \(index)"
          if !segmentRect.isEmpty {
            targets.append(ReadabilityTarget(label: label, view: view, rect: segmented.convert(segmentRect, to: root)))
          }
        }
        return
      }
      if let button = view as? NSButton {
        if !button.title.isEmpty, !visible.isEmpty {
          let titleRect = button.cell?.titleRect(forBounds: button.bounds).intersection(visible) ?? .zero
          let rect = titleRect.width >= 4 && titleRect.height >= 6 ? titleRect : visible
          targets.append(ReadabilityTarget(label: button.title, view: view, rect: button.convert(rect, to: root)))
        }
        return
      }
      if let field = view as? NSTextField, !field.isEditable {
        if !field.stringValue.isEmpty, visible.width >= 4, visible.height >= 6 {
          targets.append(ReadabilityTarget(label: field.stringValue, view: view, rect: field.convert(visible, to: root)))
        }
        return
      }
      if view.accessibilityRole() == .staticText,
         let value = view.accessibilityValue() as? String,
         !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
         !value.hasPrefix("NITRO_CHECKS:"),
         visible.width >= 4, visible.height >= 6 {
        targets.append(ReadabilityTarget(label: value, view: view, rect: view.convert(visible, to: root)))
      }
      for subview in view.subviews {
        visit(subview)
      }
    }
    visit(root)
    return targets
  }

  // MARK: - Liquid Glass merging

  /// Verifies the two `LiquidGlassView`s on the Glass tab merge inside their `LiquidGlassContainerView` the way
  /// `NSGlassEffectContainerView` merges glass: both must land in one SDF group whose smoothness spans the gap.
  func runGlassMergeChecks(window: NSWindow, contentView: NSView) async {
    guard #available(macOS 26.0, *) else {
      record("glass.merge", passed: true, detail: "Liquid Glass unavailable on this macOS")
      return
    }
    let captureDir = ProcessInfo.processInfo.environment["NITRO_MACOS_APPEARANCE_CAPTURE_DIR"]
      ?? "/tmp/nitro-macos-appearance"
    try? FileManager.default.createDirectory(atPath: captureDir, withIntermediateDirectories: true)

    func settle() async {
      await sleepMs(300)
      contentView.layoutSubtreeIfNeeded()
      window.displayIfNeeded()
      CATransaction.flush()
      await sleepMs(100)
    }
    func cycleGap(from current: Int) async -> Bool {
      guard let gapButton = findViewContainingText(in: contentView, exact: "Gap: \(current)") else {
        return false
      }
      sendClick(in: window, view: gapButton)
      await settle()
      return true
    }

    _ = evalJS("globalThis.__nitroGlassBridge.setSpacing(28); 'ok'")
    await settle()
    let defaultState = glassMergeState(in: contentView)

    // The Gap button cycles 16 -> 4 -> 48 -> 16.
    let toGap4 = await cycleGap(from: 16)
    let closeState = glassMergeState(in: contentView)
    _ = evalJS("globalThis.__nitroGlassBridge.setSpacing(80); 'ok'")
    await settle()
    let closeWideState = glassMergeState(in: contentView)

    let toGap48 = await cycleGap(from: 4)
    let farWideState = glassMergeState(in: contentView)
    _ = evalJS("globalThis.__nitroGlassBridge.setSpacing(28); 'ok'")
    await settle()
    let farState = glassMergeState(in: contentView)

    let backTo16 = await cycleGap(from: 48)

    record(
      "glass.mergeWithinSpacing",
      passed: toGap4 && defaultState.isMerged && closeState.isMerged && closeWideState.isMerged,
      detail: "gap16/spacing28: \(defaultState.description); gap4/spacing28: \(closeState.description); "
        + "gap4/spacing80: \(closeWideState.description)"
    )
    record(
      "glass.mergeAtWideSpacing",
      passed: toGap48 && farWideState.isMerged,
      detail: "gap48/spacing80: \(farWideState.description)"
    )
    record(
      "glass.noMergeBeyondSpacing",
      passed: toGap48 && backTo16 && farState.glassCount == 2 && !farState.isMerged,
      detail: "gap48/spacing28: \(farState.description)"
    )
    let summary = [
      "gap16 spacing28 merged=\(defaultState.isMerged) \(defaultState.description)",
      "gap4 spacing28 merged=\(closeState.isMerged) \(closeState.description)",
      "gap4 spacing80 merged=\(closeWideState.isMerged) \(closeWideState.description)",
      "gap48 spacing80 merged=\(farWideState.isMerged) \(farWideState.description)",
      "gap48 spacing28 merged=\(farState.isMerged) \(farState.description)",
    ].joined(separator: "\n")
    var tree: [String] = []
    if let container = allSubviews(in: contentView).first(where: { $0 is NSGlassEffectContainerView }) {
      func dumpView(_ view: NSView, _ depth: Int) {
        tree.append(String(repeating: "  ", count: depth) + "\(type(of: view)) frame=\(NSStringFromRect(view.frame)) appearance=\(view.appearance?.name.rawValue ?? "-") layerT=\(CATransform3DIsIdentity(view.layer?.transform ?? CATransform3DIdentity) ? "id" : "xf")")
        for sub in view.subviews { dumpView(sub, depth + 1) }
      }
      dumpView(container, 0)
      func dumpLayer(_ layer: CALayer, _ depth: Int) {
        tree.append(String(repeating: "  ", count: depth) + "\(Self.layerClassName(layer)) \(layer.name ?? "") \(NSStringFromRect(layer.frame))")
        for sub in layer.sublayers ?? [] { dumpLayer(sub, depth + 1) }
      }
      if let layer = container.layer { dumpLayer(layer, 0) }
    }
    try? (summary + "\n\n" + tree.joined(separator: "\n")).write(toFile: "\(captureDir)/glass-merge.txt", atomically: true, encoding: .utf8)
  }

  @available(macOS 26.0, *)
  private func glassMergeState(in contentView: NSView) -> GlassMergeState {
    let views = allSubviews(in: contentView)
    guard let container = views.compactMap({ $0 as? NSGlassEffectContainerView }).first else {
      return GlassMergeState(glassCount: 0, groupElementCounts: [], groupSmoothness: [], gap: -1)
    }
    let frames = allSubviews(in: container)
      .compactMap { $0 as? NSGlassEffectView }
      .map { $0.convert($0.bounds, to: container) }
      .sorted { $0.minX < $1.minX }
    var gap: CGFloat = -1
    if frames.count == 2 {
      gap = max(frames[1].minX - frames[0].maxX, frames[1].minY - frames[0].maxY, 0)
    }

    // AppKit renders a container's glass through private Core Animation SDF layers: each CABackdropLayer holds one
    // group, its CASDFElementLayers are the glass shapes, and the group's CASDFLayer smoothness is the merge radius.
    var counts: [Int] = []
    var smoothness: [CGFloat] = []
    for backdrop in collectLayers(container.layer).filter({ Self.layerClassName($0) == "CABackdropLayer" }) {
      let layers = collectLayers(backdrop)
      let elements = layers.filter { Self.layerClassName($0) == "CASDFElementLayer" }.count
      guard elements > 0 else { continue }
      let sdf = layers.first { Self.layerClassName($0) == "CASDFLayer" }
      counts.append(elements)
      smoothness.append((sdf?.value(forKey: "smoothness") as? NSNumber).map { CGFloat($0.doubleValue) } ?? 0)
    }
    return GlassMergeState(glassCount: frames.count, groupElementCounts: counts, groupSmoothness: smoothness, gap: gap)
  }

  private static func layerClassName(_ layer: CALayer) -> String {
    NSStringFromClass(type(of: layer))
  }
}
