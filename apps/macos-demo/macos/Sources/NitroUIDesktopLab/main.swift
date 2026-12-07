import AppKit
import Foundation
import NitroDemoHost
import NitroDesktop
import NitroUIApp
import NitroUINavigation
@_spi(Testing) import NitroUIRenderer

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
    activeDemoDelegate?.window?.contentView?.bounds.size ?? CGSize(width: 1200, height: 800)
  }
  width?.pointee = Double(size.width)
  height?.pointee = Double(size.height)
}

@MainActor
final class DemoAppDelegate: NitroUIAppDelegate {
  private var autopilot: DemoAutopilot?

  override var windowTitle: String { "Desktop Lab" }
  override var defaultContentSize: CGSize { CGSize(width: 1100, height: 700) }

  override func registerAppModules() {
    activeDemoDelegate = self
    nitroDemoSetHostCallbacks(cProvideListMetrics, cShowAboutPanel, cProvideWindowSize)
    nitroUIRegisterAppModules()
    nitroDemoRegisterHost()
  }

  override func mountRoot() {
    super.mountRoot()
    configureWindowChrome()
  }

  override func applicationDidFinishLaunching(_ notification: Notification) {
    let isAutopilot = ProcessInfo.processInfo.environment["NITRO_DEMO_AUTOPILOT"] == "1"
    #if DEBUG
      if isAutopilot == false, ProcessInfo.processInfo.arguments.contains("-NitroUIDevServerURL")
        || ProcessInfo.processInfo.environment["NITRO_DEV_SERVER_URL"] != nil
      {
        registerDevLoader()
      }
    #endif
    super.applicationDidFinishLaunching(notification)
    installAboutMenuItem()

    if isAutopilot {
      let runner = DemoAutopilot(delegate: self)
      autopilot = runner
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) {
        runner.start()
      }
    }
    if ProcessInfo.processInfo.environment["NITRO_DEMO_HEADLESS"] != "1" {
      NSApp.activate(ignoringOtherApps: true)
    }
  }

  override func applicationWillTerminate(_ notification: Notification) {
    NSApp.dockTile.badgeLabel = nil
    super.applicationWillTerminate(notification)
  }

  @objc func showAboutDialog(_ sender: Any? = nil) {
    let credits = NSAttributedString(
      string: "Built on NitroUI",
      attributes: [
        .font: NSFont.systemFont(ofSize: 12),
        .foregroundColor: NSColor.secondaryLabelColor,
      ]
    )
    NSApp.orderFrontStandardAboutPanel(options: [
      .applicationName: "Desktop Lab",
      .applicationVersion: "0.3.0",
      .credits: credits,
    ])
  }

  private func configureWindowChrome() {
    guard let window else { return }

    // Standard macOS full-height sidebar + unified toolbar chrome with native traffic lights.
    window.styleMask.insert(.fullSizeContentView)
    window.titlebarAppearsTransparent = false
    window.titleVisibility = .visible
    window.toolbarStyle = .unified
    window.isMovableByWindowBackground = false
    window.minSize = NSSize(width: 900, height: 600)
    window.isOpaque = true
    window.backgroundColor = .windowBackgroundColor
  }

  private func installAboutMenuItem() {
    guard let appMenu = NSApp.mainMenu?.items.first?.submenu else { return }
    if let existing = appMenu.items.first(where: { $0.title.hasPrefix("About ") }) {
      existing.action = #selector(showAboutDialog(_:))
      existing.target = self
      return
    }
    let aboutItem = NSMenuItem(
      title: "About Desktop Lab",
      action: #selector(showAboutDialog(_:)),
      keyEquivalent: ""
    )
    aboutItem.target = self
    appMenu.insertItem(aboutItem, at: 0)
    appMenu.insertItem(.separator(), at: 1)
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
