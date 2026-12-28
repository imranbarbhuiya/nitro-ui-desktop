import Foundation

/// The data the app shares with its widgets, and the widget extension in the app. The JavaScript side is in
/// `src/checks/widgetChecks.ts`.
extension SelfTestRunner {
  func runWidgetChecks() {
    let folder = FileManager.default.homeDirectoryForCurrentUser
      .appendingPathComponent(Bundle.main.object(forInfoDictionaryKey: "NitroUIWidgetData") as? String ?? "<no key>", isDirectory: true)

    let roundTrip = evalJS("globalThis.__nitroWidgetData('self-test', true)") ?? "<nil>"
    record(
      "widgets.dataRoundTrip",
      passed: roundTrip == #"{"missing":true,"stored":{"text":"é\"\n","list":[1,null]},"removed":true,"appGroup":null}"#,
      detail: roundTrip
    )

    // A kind with path separators stays inside the folder.
    _ = evalJS("globalThis.__nitroWidgetData('../self-test', false)")
    let escaped = folder.appendingPathComponent("%2E%2E%2Fself-test.json")
    let outside = folder.deletingLastPathComponent().appendingPathComponent("self-test.json")
    let isInside = FileManager.default.fileExists(atPath: escaped.path)
    let isOutside = FileManager.default.fileExists(atPath: outside.path)
    record("widgets.kindStaysInFolder", passed: isInside && !isOutside, detail: "inside=\(isInside) outside=\(isOutside) folder=\(folder.path)")
    try? FileManager.default.removeItem(at: escaped)

    let plugIns = Bundle.main.builtInPlugInsURL?.appendingPathComponent("NitroUIWidgets.appex")
    let widgets = plugIns.flatMap { Bundle(url: $0) }
    let resource = widgets?.url(forResource: "widgets", withExtension: isDebugBuild ? "js" : "hbc")
    record(
      "widgets.extensionInApp",
      passed: resource != nil && widgets?.object(forInfoDictionaryKey: "NitroUIWidgetData") as? String == Bundle.main.object(forInfoDictionaryKey: "NitroUIWidgetData") as? String,
      detail: "extension=\(widgets?.bundleIdentifier ?? "<nil>") bundle=\(resource?.lastPathComponent ?? "<nil>")"
    )
  }

  private var isDebugBuild: Bool {
    #if DEBUG
      return true
    #else
      return false
    #endif
  }
}
