import AppKit
import Foundation
import NitroAppModules
import NitroDesktop
import NitroUIRenderer
import NitroUIRuntime

private let demoSidebarWidth: CGFloat = 224

@MainActor
private weak var activeDemoDelegate: DemoAppDelegate?

private func cProvideListMetrics() -> NitroDemoListMetricsC {
  MainActor.assumeIsolated {
    guard let contentView = activeDemoDelegate?.window?.contentView,
          let metrics = NitroListDiagnostics.inspect(in: contentView).first else {
      return NitroDemoListMetricsC(
        totalItems: 0,
        activeCells: 0,
        pooledCells: 0,
        liveCells: 0,
        scrollOffsetY: 0,
        maxScrollOffsetY: 0,
        firstVisibleRow: -1,
        lastVisibleRow: -1
      )
    }
    return NitroDemoListMetricsC(
      totalItems: Int32(metrics.totalItemCount),
      activeCells: Int32(metrics.activeCellCount),
      pooledCells: Int32(metrics.pooledCellCount),
      liveCells: Int32(metrics.liveCellCount),
      scrollOffsetY: Double(metrics.scrollOffset.y),
      maxScrollOffsetY: Double(metrics.maxScrollOffset.y),
      firstVisibleRow: Int32(metrics.visibleRange?.lowerBound ?? -1),
      lastVisibleRow: Int32(metrics.visibleRange?.upperBound ?? -1)
    )
  }
}

private func cShowAboutPanel() {
  MainActor.assumeIsolated {
    activeDemoDelegate?.showAboutDialog()
  }
}

private func cProvideWindowSize(_ width: UnsafeMutablePointer<Double>?, _ height: UnsafeMutablePointer<Double>?) {
  let size: CGSize = MainActor.assumeIsolated {
    activeDemoDelegate?.window?.contentView?.bounds.size ?? CGSize(width: 1120, height: 740)
  }
  width?.pointee = Double(size.width)
  height?.pointee = Double(size.height)
}

@MainActor
final class DemoAppDelegate: NitroUIAppDelegate {
  private var autopilot: DemoAutopilot?
  private var sidebarMaterialView: NSVisualEffectView?
  private var titlebarDragView: WindowTitlebarDragView?

  override var windowTitle: String { "NitroUI Desktop Lab" }
  override var defaultContentSize: CGSize { CGSize(width: 1120, height: 740) }

  override func registerAppModules() {
    activeDemoDelegate = self
    nitroDemoSetHostCallbacks(cProvideListMetrics, cShowAboutPanel, cProvideWindowSize)
    nitroUIRegisterAppModules()
  }

  override func mountRoot() {
    super.mountRoot()
    configureWindowChrome()
  }

  override func applicationDidFinishLaunching(_ notification: Notification) {
    super.applicationDidFinishLaunching(notification)
    installAboutMenuItem()

    let isAutopilot = ProcessInfo.processInfo.environment["NITRO_DEMO_AUTOPILOT"] == "1"
    if isAutopilot {
      let runner = DemoAutopilot(delegate: self)
      autopilot = runner
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
        runner.start()
      }
    } else {
      NSApp.activate(ignoringOtherApps: true)
    }
  }

  override func applicationWillTerminate(_ notification: Notification) {
    NSApp.dockTile.badgeLabel = nil
    super.applicationWillTerminate(notification)
  }

  @objc func showAboutDialog(_ sender: Any? = nil) {
    let credits = NSAttributedString(
      string: "Unofficial experiment built on NitroUI",
      attributes: [
        .font: NSFont.systemFont(ofSize: 12),
        .foregroundColor: NSColor.secondaryLabelColor,
      ]
    )
    NSApp.orderFrontStandardAboutPanel(options: [
      .applicationName: "NitroUI Desktop Lab",
      .applicationVersion: "0.3.0",
      .credits: credits,
    ])
  }

  private func configureWindowChrome() {
    guard let window, let contentView = window.contentView else { return }

    // Unified hidden-inset title bar with traffic lights cleanly inset inside the sidebar header.
    window.styleMask.insert(.fullSizeContentView)
    window.titlebarAppearsTransparent = true
    window.titleVisibility = .hidden
    window.toolbarStyle = .unified
    window.isMovableByWindowBackground = false
    window.minSize = NSSize(width: 900, height: 600)
    window.isOpaque = false
    window.backgroundColor = .clear

    // Native macOS sidebar material behind the left navigation rail.
    sidebarMaterialView?.removeFromSuperview()
    let material = NSVisualEffectView(
      frame: NSRect(x: 0, y: 0, width: demoSidebarWidth, height: contentView.bounds.height)
    )
    material.material = .sidebar
    material.blendingMode = .behindWindow
    material.state = .followsWindowActiveState
    material.autoresizingMask = [.height]
    contentView.addSubview(material, positioned: .below, relativeTo: nil)
    sidebarMaterialView = material

    // Subtle top drag strip across the unified titlebar region without blocking sidebar buttons.
    titlebarDragView?.removeFromSuperview()
    let dragStrip = WindowTitlebarDragView(
      frame: NSRect(x: 0, y: 0, width: contentView.bounds.width, height: 34)
    )
    dragStrip.autoresizingMask = [.width]
    contentView.addSubview(dragStrip, positioned: .below, relativeTo: nil)
    titlebarDragView = dragStrip
  }

  private func installAboutMenuItem() {
    guard let appMenu = NSApp.mainMenu?.items.first?.submenu else { return }
    if appMenu.items.contains(where: { $0.title.hasPrefix("About ") }) {
      return
    }
    let aboutItem = NSMenuItem(
      title: "About NitroUI Desktop Lab",
      action: #selector(showAboutDialog(_:)),
      keyEquivalent: ""
    )
    aboutItem.target = self
    appMenu.insertItem(aboutItem, at: 0)
    appMenu.insertItem(.separator(), at: 1)
  }
}

private final class WindowTitlebarDragView: NSView {
  override var isFlipped: Bool { true }

  override func mouseDown(with event: NSEvent) {
    window?.performDrag(with: event)
  }
}

@main
struct NitroUIDesktopLabMain {
  @MainActor
  static func main() {
    let app = NSApplication.shared
    let isAutopilot = ProcessInfo.processInfo.environment["NITRO_DEMO_AUTOPILOT"] == "1"
    let headless = ProcessInfo.processInfo.environment["NITRO_DEMO_HEADLESS"] == "1"
    app.setActivationPolicy((isAutopilot && headless) ? .accessory : .regular)
    let delegate = DemoAppDelegate()
    app.delegate = delegate
    withExtendedLifetime(delegate) {
      app.run()
    }
  }
}
