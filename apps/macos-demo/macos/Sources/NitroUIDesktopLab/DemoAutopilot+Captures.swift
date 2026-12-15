import AppKit
import CoreGraphics
import Foundation
import ImageIO
import Metal
@_spi(Testing) import NitroUIRenderer
import QuartzCore
import UniformTypeIdentifiers

/// The capture run: what the autopilot does instead of the tour when `NITRO_DEMO_CAPTURE_DIR` is set.
///
/// It saves, in Light and then Dark, a PNG of the whole window for each screen (`screen-<name>-<appearance>.png`)
/// and a padded crop of each control the guides document (`control-<slug>-<appearance>.png`), plus
/// `capture-info.json`. `site/scripts/captures.ts` turns that directory into the website's assets.
///
/// Everything is rendered in-process, by Core Animation, from the window's own layer tree: no screen recording, no
/// window-server capture, no system permission, and the window may be covered by other windows. Drawing the views
/// into a bitmap instead (`cacheDisplay`) loses every material: Liquid Glass comes out as flat white, the sidebar
/// selection as a black bar, and glass button bezels disappear.
extension DemoAutopilot {
  private static let captureContentSize = NSSize(width: 1200, height: 800)
  /// The toolbar crop comes from the narrowest window the app allows, so the strip isn't mostly empty space.
  private static let toolbarContentSize = NSSize(width: 900, height: 600)
  private static let captureScale: CGFloat = 2
  /// Points of window background kept around a control. Specimens on the stage are at least 44 points apart.
  private static let controlPadding: CGFloat = 14

  private static let captureScreens: [(key: String, keyCode: UInt16, name: String)] = [
    ("1", 18, "overview"),
    ("2", 19, "inbox"),
    ("3", 20, "controls"),
    ("4", 21, "liquid-glass"),
    ("5", 23, "composer"),
    ("6", 22, "desktop"),
  ]

  /// The control guides' slugs with a specimen on the capture stage (`CaptureStageScreen.tsx`).
  private static let stageControls = [
    "button", "segmented-control", "switch", "checkbox", "radio-group", "slider", "stepper",
    "progress-indicator", "pop-up-button", "combo-box", "search-field", "date-picker", "color-well",
    "source-list",
  ]

  private struct CaptureError: Error, CustomStringConvertible {
    let description: String
  }

  func runCaptures(window: NSWindow, contentView: NSView, directory: String) async {
    // A covered window makes the app eligible for App Nap, which would stretch every wait below.
    let activity = ProcessInfo.processInfo.beginActivity(options: .userInitiated, reason: "Saving captures")
    var saved: [String] = []
    var failure: String?

    do {
      try FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
      // Nothing here needs the window in view, so it goes behind every other window while the run lasts.
      window.orderBack(nil)
      window.setContentSize(Self.captureContentSize)
      // Controls, the sidebar selection and the traffic lights are drawn dimmed in a window that isn't key.
      window.becomeKey()
      window.becomeMain()

      for (segment, appearance) in ["light", "dark"].enumerated() {
        try selectAppearance(segment: segment, in: window)
        await settle(window, ms: 500)

        for screen in Self.captureScreens {
          sendKeyDown(in: window, characters: screen.key, keyCode: screen.keyCode, modifiers: [.command])
          if screen.name == "inbox" {
            try await waitForInboxRows(in: contentView)
          }
          await settle(window, ms: 600)
          let path = "\(directory)/screen-\(screen.name)-\(appearance).png"
          try Self.writePNG(try await renderWindow(window), to: path)
          saved.append(path)
        }

        sendKeyDown(in: window, characters: "0", keyCode: 29, modifiers: [.command])
        await settle(window, ms: 600)
        let stage = try await renderWindow(window)
        for slug in Self.stageControls {
          guard let rect = specimenRect(slug: slug, in: contentView) else {
            throw CaptureError(description: "No view labelled capture:\(slug) on the capture stage.")
          }
          let path = "\(directory)/control-\(slug)-\(appearance).png"
          let padded = rect.insetBy(dx: -Self.controlPadding, dy: -Self.controlPadding)
          try Self.writePNG(try Self.crop(stage, to: padded, of: window), to: path)
          saved.append(path)
        }

        // The toolbar belongs to the window frame, so its capture is the top strip of the window, on the Inbox
        // screen, where the toolbar also has its search field.
        sendKeyDown(in: window, characters: "2", keyCode: 19, modifiers: [.command])
        window.setContentSize(Self.toolbarContentSize)
        try await waitForInboxRows(in: contentView)
        await settle(window, ms: 600)
        let toolbarHeight = window.frame.height - window.contentLayoutRect.maxY
        guard toolbarHeight > 0 else {
          throw CaptureError(description: "The window has no toolbar to capture.")
        }
        let strip = NSRect(x: 0, y: window.frame.height - toolbarHeight, width: window.frame.width, height: toolbarHeight)
        let toolbarPath = "\(directory)/control-window-toolbar-\(appearance).png"
        try Self.writePNG(try Self.crop(try await renderWindow(window), to: strip, of: window), to: toolbarPath)
        saved.append(toolbarPath)
        window.setContentSize(Self.captureContentSize)
      }

      try Self.captureInfo().write(toFile: "\(directory)/capture-info.json", atomically: true, encoding: .utf8)
    } catch {
      failure = String(describing: error)
    }

    ProcessInfo.processInfo.endActivity(activity)

    if let failure {
      fputs("DEMO_CAPTURE_ERROR: \(failure)\n", stderr)
      exit(1)
    }
    print("DEMO_CAPTURE_SUMMARY: saved=\(saved.count) directory=\(directory)")
    fflush(stdout)
    NSApp.terminate(nil)
  }

  // MARK: - Driving the app

  /// Chooses Light (0) or Dark (1) in the toolbar's appearance control, so the app's own state changes with it.
  private func selectAppearance(segment: Int, in window: NSWindow) throws {
    guard let control = window.toolbar?.items.compactMap({ $0.view as? NSSegmentedControl }).first,
          control.segmentCount > segment,
          let action = control.action else {
      throw CaptureError(description: "The toolbar has no appearance control.")
    }
    control.selectedSegment = segment
    _ = control.sendAction(action, to: control.target)
  }

  private func settle(_ window: NSWindow, ms: Int) async {
    await sleepMs(ms)
    window.contentView?.layoutSubtreeIfNeeded()
    window.displayIfNeeded()
    CATransaction.flush()
  }

  private func waitForInboxRows(in contentView: NSView) async throws {
    for _ in 0 ..< 80 {
      await sleepMs(30)
      contentView.layoutSubtreeIfNeeded()
      if let metrics = NitroListDiagnostics.inspect(in: contentView).first,
         metrics.totalItemCount == 100_000,
         metrics.activeCellCount > 0 {
        return
      }
    }
    throw CaptureError(description: "The Inbox list never showed its rows.")
  }

  /// The union, in window coordinates, of every view on the stage whose accessibility label is `capture:<slug>`.
  private func specimenRect(slug: String, in contentView: NSView) -> NSRect? {
    let label = "capture:\(slug)"
    var union: NSRect?
    for view in allSubviews(in: contentView) where view.accessibilityLabel() == label {
      // An outline view is as tall as its rows; the scroll view around it is the control's frame.
      let target = view is NSTableView ? (view.enclosingScrollView ?? view) : view
      let rect = target.convert(target.bounds, to: nil)
      union = union.map { $0.union(rect) } ?? rect
    }
    return union
  }

  // MARK: - Rendering

  /// The whole window (title bar, toolbar and content) at 2x in sRGB, transparent outside its rounded corners.
  private func renderWindow(_ window: NSWindow) async throws -> CGImage {
    guard let frameView = window.contentView?.superview, let layer = frameView.layer else {
      throw CaptureError(description: "The window has no layer-backed frame view.")
    }
    frameView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()
    // The first frame a process renders has come back empty before. An empty one is rendered again, never saved.
    for _ in 0 ..< 10 {
      CATransaction.flush()
      if let image = Self.renderLayerTree(layer, size: frameView.bounds.size), Self.isOpaqueAtCenter(image) {
        return try Self.clipToWindowShape(image, of: window)
      }
      await sleepMs(100)
    }
    throw CaptureError(description: "Core Animation rendered an empty window.")
  }

  /// Renders `layer`'s sublayers with `CARenderer` into a Metal texture. They move to a temporary root for the frame
  /// and back afterwards, so the window's own root layer never leaves its window.
  private static func renderLayerTree(_ layer: CALayer, size: CGSize) -> CGImage? {
    let width = Int((size.width * captureScale).rounded())
    let height = Int((size.height * captureScale).rounded())
    guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
          let device = MTLCreateSystemDefaultDevice(),
          let queue = device.makeCommandQueue() else {
      return nil
    }
    let descriptor = MTLTextureDescriptor.texture2DDescriptor(
      pixelFormat: .bgra8Unorm,
      width: width,
      height: height,
      mipmapped: false
    )
    descriptor.usage = [.renderTarget, .shaderRead]
    descriptor.storageMode = .shared
    guard let texture = device.makeTexture(descriptor: descriptor) else { return nil }

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    let sublayers = layer.sublayers ?? []
    let root = CALayer()
    root.frame = CGRect(x: 0, y: 0, width: width, height: height)
    let container = CALayer()
    container.frame = CGRect(origin: .zero, size: size)
    container.anchorPoint = .zero
    container.position = .zero
    container.transform = CATransform3DMakeScale(captureScale, captureScale, 1)
    container.isGeometryFlipped = layer.isGeometryFlipped
    for sublayer in sublayers {
      sublayer.removeFromSuperlayer()
      container.addSublayer(sublayer)
    }
    root.addSublayer(container)
    CATransaction.commit()

    let renderer = CARenderer(
      mtlTexture: texture,
      options: [kCARendererMetalCommandQueue: queue, kCARendererColorSpace: colorSpace]
    )
    renderer.layer = root
    renderer.bounds = root.frame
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
    for sublayer in sublayers {
      sublayer.removeFromSuperlayer()
      layer.addSublayer(sublayer)
    }
    CATransaction.commit()
    CATransaction.flush()

    let bytesPerRow = width * 4
    var pixels = [UInt8](repeating: 0, count: bytesPerRow * height)
    texture.getBytes(&pixels, bytesPerRow: bytesPerRow, from: MTLRegionMake2D(0, 0, width, height), mipmapLevel: 0)
    // The texture's first row is the bottom of the layer tree.
    var topDown = [UInt8](repeating: 0, count: pixels.count)
    for row in 0 ..< height {
      let source = (height - 1 - row) * bytesPerRow
      topDown.replaceSubrange(row * bytesPerRow ..< (row + 1) * bytesPerRow, with: pixels[source ..< source + bytesPerRow])
    }
    guard let provider = CGDataProvider(data: Data(topDown) as CFData) else { return nil }
    return CGImage(
      width: width,
      height: height,
      bitsPerComponent: 8,
      bitsPerPixel: 32,
      bytesPerRow: bytesPerRow,
      space: colorSpace,
      bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue),
      provider: provider,
      decode: nil,
      shouldInterpolate: true,
      intent: .defaultIntent
    )
  }

  private static func isOpaqueAtCenter(_ image: CGImage) -> Bool {
    guard let data = image.dataProvider?.data, let bytes = CFDataGetBytePtr(data) else { return false }
    // BGRA: alpha is the fourth byte of a pixel.
    let offset = (image.height / 2) * image.bytesPerRow + (image.width / 2) * 4 + 3
    return offset < CFDataGetLength(data) && bytes[offset] == 255
  }

  /// Clears what is outside the window's shape. AppKit describes that shape with a corner mask, a small image whose
  /// middle stretches; nothing in the layer tree has those corners, so the mask is applied here. `_cornerMask` is
  /// private AppKit API: the capture fails, instead of saving square corners, if a future macOS drops it.
  private static func clipToWindowShape(_ image: CGImage, of window: NSWindow) throws -> CGImage {
    let selector = Selector(("_cornerMask"))
    guard window.responds(to: selector),
          let mask = window.perform(selector)?.takeUnretainedValue() as? NSImage else {
      throw CaptureError(description: "AppKit gave no corner mask for the window (NSWindow._cornerMask).")
    }
    guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
          let context = CGContext(
            data: nil,
            width: image.width,
            height: image.height,
            bitsPerComponent: 8,
            bytesPerRow: 0,
            space: colorSpace,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
          ) else {
      throw CaptureError(description: "Could not create a bitmap for the window's shape.")
    }
    // The mask's corners are in points, so it is drawn in points; the image goes over it pixel for pixel.
    context.saveGState()
    context.scaleBy(x: captureScale, y: captureScale)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
    mask.draw(in: NSRect(origin: .zero, size: window.frame.size))
    NSGraphicsContext.restoreGraphicsState()
    context.restoreGState()
    context.setBlendMode(.sourceIn)
    context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
    guard let clipped = context.makeImage() else {
      throw CaptureError(description: "Could not clip the window to its shape.")
    }
    return clipped
  }

  /// `rect` of a rendered window, given in window coordinates (points, origin at the bottom left).
  private static func crop(_ image: CGImage, to rect: NSRect, of window: NSWindow) throws -> CGImage {
    let pixels = CGRect(
      x: rect.minX * captureScale,
      y: (window.frame.height - rect.maxY) * captureScale,
      width: rect.width * captureScale,
      height: rect.height * captureScale
    ).integral
    guard let cropped = image.cropping(to: pixels) else {
      throw CaptureError(description: "Could not crop \(rect) from the window.")
    }
    return cropped
  }

  private static func writePNG(_ image: CGImage, to path: String) throws {
    let url = URL(fileURLWithPath: path) as CFURL
    guard let destination = CGImageDestinationCreateWithURL(url, UTType.png.identifier as CFString, 1, nil) else {
      throw CaptureError(description: "Could not create \(path).")
    }
    CGImageDestinationAddImage(destination, image, nil)
    guard CGImageDestinationFinalize(destination) else {
      throw CaptureError(description: "Could not write \(path).")
    }
  }

  /// The macOS version, as `sw_vers -productVersion` prints it, and today's date.
  private static func captureInfo() throws -> String {
    let version = ProcessInfo.processInfo.operatingSystemVersion
    var macOS = "\(version.majorVersion).\(version.minorVersion)"
    if version.patchVersion > 0 {
      macOS += ".\(version.patchVersion)"
    }
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.dateFormat = "yyyy-MM-dd"
    let info = ["macOS": macOS, "capturedAt": formatter.string(from: Date())]
    let data = try JSONSerialization.data(withJSONObject: info, options: [.prettyPrinted, .sortedKeys])
    return String(decoding: data, as: UTF8.self) + "\n"
  }
}
