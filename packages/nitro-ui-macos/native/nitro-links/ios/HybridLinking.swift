internal import AppKit
internal import Foundation
internal import NitroModules

final class HybridLinking: HybridLinkingSpec {
  static func openURL(url: String) throws -> any Promise<Void> {
    guard let target = URL(string: url) else {
      throw RuntimeError("\(url) is not a valid URL.")
    }
    let promise: any Promise<Void> = .pending()
    // Like iOS, where `UIApplication.open` fails for these, a URL that parses but can't be opened rejects the promise.
    guard let scheme = target.scheme, !scheme.isEmpty else {
      promise.reject(error: RuntimeError("\(url) has no scheme. Pass an absolute URL such as https://example.com."))
      return promise
    }
    guard scheme.lowercased() != "file" else {
      promise.reject(error: RuntimeError(
        "Linking.openURL does not open file URLs (\(url)). Use DesktopShell.openPath from nitro-ui-desktop to open files."
      ))
      return promise
    }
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
