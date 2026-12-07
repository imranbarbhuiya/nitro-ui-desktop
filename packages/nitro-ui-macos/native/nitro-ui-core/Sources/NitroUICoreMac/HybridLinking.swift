internal import AppKit
internal import Foundation
internal import NitroModules

final class HybridLinking: HybridLinkingSpec {
  static func openURL(url: String) throws -> any Promise<Void> {
    guard let target = URL(string: url) else {
      throw RuntimeError("\(url) is not a valid URL.")
    }
    guard let scheme = target.scheme, !scheme.isEmpty else {
      throw RuntimeError("\(url) has no scheme. Pass an absolute URL such as https://example.com.")
    }
    guard scheme.lowercased() != "file" else {
      throw RuntimeError(
        "Linking.openURL does not open file URLs (\(url)). Use DesktopShell.openPath from nitro-ui-desktop to open files."
      )
    }
    let promise: any Promise<Void> = .pending()
    NSWorkspace.shared.open(target, configuration: NSWorkspace.OpenConfiguration()) { _, error in
      if let error {
        promise.reject(error: RuntimeError("No app could open \(url): \(error.localizedDescription)"))
      } else {
        promise.resolve()
      }
    }
    return promise
  }
}
