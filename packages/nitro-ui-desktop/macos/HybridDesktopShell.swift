internal import AppKit
internal import Foundation
internal import NitroModules

final class HybridDesktopShell: HybridNativeDesktopShellSpec {
  static func openUrl(url: String) throws -> any Promise<Bool> {
    return .async {
      let target = try Self.externalURL(from: url)
      return await Self.openOnMain(target)
    }
  }

  static func openPath(path: String) throws -> any Promise<Bool> {
    return .async {
      let target = try Self.existingFileURL(path)
      return await Self.openOnMain(target)
    }
  }

  static func revealInFileManager(path: String) throws {
    let url = try existingFileURL(path)
    NSWorkspace.shared.activateFileViewerSelecting([url])
  }

  static func moveToTrash(path: String) throws -> any Promise<String> {
    return .async {
      let url = try Self.existingFileURL(path)
      var resultingURL: NSURL?
      try FileManager.default.trashItem(at: url, resultingItemURL: &resultingURL)
      return resultingURL?.path ?? ""
    }
  }

  /// Accepts absolute URLs with any scheme except `file:`, which `openPath` handles.
  private static func externalURL(from string: String) throws -> URL {
    guard let parsed = URL(string: string), let scheme = parsed.scheme, !scheme.isEmpty else {
      throw RuntimeError(
        "DesktopShell.openUrl needs an absolute URL with a scheme, such as 'https://example.com' (got '\(string)')."
      )
    }
    if scheme.lowercased() == "file" {
      throw RuntimeError("DesktopShell.openUrl does not open file: URLs. Use DesktopShell.openPath for local files.")
    }
    return parsed
  }

  private static func existingFileURL(_ path: String) throws -> URL {
    guard FileManager.default.fileExists(atPath: path) else {
      throw RuntimeError("Path does not exist: '\(path)'.")
    }
    return URL(fileURLWithPath: path)
  }

  private static func openOnMain(_ url: URL) async -> Bool {
    return await withCheckedContinuation { continuation in
      DispatchQueue.main.async {
        continuation.resume(returning: NSWorkspace.shared.open(url))
      }
    }
  }
}
