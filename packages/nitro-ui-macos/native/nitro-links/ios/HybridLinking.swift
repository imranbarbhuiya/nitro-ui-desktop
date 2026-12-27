internal import AppKit
internal import Foundation
internal import NitroModules

final class HybridLinking: HybridLinkingSpec {
  static func canOpenURL(url: String) throws -> any Promise<Bool> {
    let target = try targetURL(url)
    // `openURL` rejects these even though Launch Services knows an app for a file.
    guard let scheme = target.scheme, !scheme.isEmpty, scheme.lowercased() != "file" else {
      return .resolved(with: false)
    }
    let supported = NSWorkspace.shared.urlForApplication(toOpen: target) != nil
    return .resolved(with: supported)
  }

  /// macOS has no settings page per app, so this opens System Settings.
  static func openSettings() throws -> any Promise<Void> {
    let promise: any Promise<Void> = .pending()
    guard let settings = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.apple.systempreferences") else {
      promise.reject(error: RuntimeError("System Settings could not be found."))
      return promise
    }
    NSWorkspace.shared.openApplication(at: settings, configuration: NSWorkspace.OpenConfiguration()) { _, error in
      if let error {
        promise.reject(error: RuntimeError("System Settings could not be opened: \(error.localizedDescription)"))
      } else {
        promise.resolve()
      }
    }
    return promise
  }

  static func openURL(url: String) throws -> any Promise<Void> {
    let target = try targetURL(url)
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

  private static func targetURL(_ url: String) throws -> URL {
    guard !url.isEmpty, let target = URL(string: url) else {
      throw RuntimeError("\(url) is not a valid URL.")
    }
    return target
  }
}
