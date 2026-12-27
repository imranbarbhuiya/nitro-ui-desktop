import AppKit
import Foundation
@_spi(Testing) import NitroUIRenderer

/// What JavaScript hears about the app's state, its window's scene, links and fonts. The JavaScript side is in
/// `src/checks/appStateChecks.ts`.
extension SelfTestRunner {
  struct AppStateReport: Decodable {
    var scene: String
    var app: String
    var sceneStates: [String]
    var appStates: [String]
    var urls: [String]
    var links: [String: Bool]
  }

  func takeAppState() -> AppStateReport? {
    guard let raw = evalJS("globalThis.__nitroAppState.take()") else { return nil }
    return try? JSONDecoder().decode(AppStateReport.self, from: Data(raw.utf8))
  }

  func runAppStateChecks(window: NSWindow) async {
    let isActive = NSApp.isActive
    let atRest = takeAppState()
    record(
      "appState.matchesTheApp",
      passed: atRest?.app == (isActive ? "active" : "inactive")
        && atRest?.scene == (isActive ? "foreground-active" : "foreground-inactive"),
      detail: "isActive=\(isActive) app=\(atRest?.app ?? "<nil>") scene=\(atRest?.scene ?? "<nil>")"
    )

    await runSceneURLCheck()
    await runCanOpenURLCheck()
    runRejectedFontCheck()
  }

  /// A link opened while the app runs reaches the scene's listener.
  private func runSceneURLCheck() async {
    let url = URL(string: "nitro-appstate://opened?a=1")!
    // The app's own handler would open the desktop module's listeners too.
    let installed = delegate.openURLsHandler
    delegate.openURLsHandler = { _ in }
    delegate.application(NSApp, open: [url])
    delegate.openURLsHandler = installed
    let urls = takeAppState()?.urls ?? []
    record("appState.sceneReceivesURL", passed: urls == [url.absoluteString], detail: "urls=\(urls)")

    let link = NSUserActivity(activityType: NSUserActivityTypeBrowsingWeb)
    link.webpageURL = URL(string: "https://example.com/universal?b=2")!
    delegate.openURLsHandler = { _ in }
    let continued = delegate.application(NSApp, continue: link) { _ in }
    let ignored = delegate.application(NSApp, continue: NSUserActivity(activityType: "com.example.other")) { _ in }
    delegate.openURLsHandler = installed
    let links = takeAppState()?.urls ?? []
    record(
      "appState.sceneReceivesUniversalLink",
      passed: continued && !ignored && links == ["https://example.com/universal?b=2"],
      detail: "continued=\(continued) other=\(ignored) urls=\(links)"
    )
  }

  private func runCanOpenURLCheck() async {
    let expected = ["https://example.com": true, "nitro-no-app-has-this-scheme://x": false, "file:///Applications": false]
    guard let data = try? JSONEncoder().encode(Array(expected.keys)) else { return }
    _ = evalJS("globalThis.__nitroAppState.checkLinks(\(String(decoding: data, as: UTF8.self))); 'ok'")
    var links: [String: Bool] = [:]
    _ = await waitUntil {
      links = takeAppState()?.links ?? [:]
      return links.count == expected.count
    }
    record("appState.canOpenURL", passed: links == expected, detail: "links=\(links)")
  }

  private func runRejectedFontCheck() {
    let packaged = evalJS("String(globalThis.__nitroAppState.fonts('NitroMissingFont'))") ?? "<nil>"
    record("appState.missingFontIsNotReported", passed: packaged == "false,false", detail: packaged)
  }

  /// The window's closed listener runs when a reload discards the window, once.
  func countingClosedReports(during reload: () async -> Void) async {
    var reports = 0
    let previousObserver = UIErrorHandler.observer
    UIErrorHandler.observer = { error in
      if String(describing: error).contains("NITRO_WINDOW_CLOSED_CHECK") {
        reports += 1
      } else {
        previousObserver?(error)
      }
    }
    _ = evalJS("globalThis.__nitroAppState.reportClosed(); 'ok'")
    await reload()
    UIErrorHandler.observer = previousObserver
    record("appState.closedListenerRunsOnReload", passed: reports == 1, detail: "reports=\(reports)")
  }
}
