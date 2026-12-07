import AppKit
import Foundation
import QuartzCore

extension SelfTestRunner {
  /// Image pipeline, Liquid Glass and `Linking` regressions.
  func runImageFixesChecks(window: NSWindow, contentView: NSView) async {
    runLinkingSchemeChecks()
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
    guard let raw = evalJS(script),
          let data = raw.data(using: .utf8),
          let result = try? JSONSerialization.jsonObject(with: data) as? [String: String] else {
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
}
