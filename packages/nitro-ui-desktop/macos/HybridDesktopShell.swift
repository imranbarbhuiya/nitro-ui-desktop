internal import AppKit
internal import Foundation
internal import NitroModules

final class HybridDesktopShell: HybridNativeDesktopShellSpec {
  static func openUrl(url: String) throws -> any Promise<Bool> {
    guard let parsed = URL(string: url), parsed.scheme != nil else {
      throw RuntimeError("Invalid URL '\(url)'.")
    }
    return .async {
      await withCheckedContinuation { continuation in
        DispatchQueue.main.async {
          continuation.resume(returning: NSWorkspace.shared.open(parsed))
        }
      }
    }
  }

  static func openPath(path: String) throws -> any Promise<Bool> {
    guard FileManager.default.fileExists(atPath: path) else {
      throw RuntimeError("Path does not exist: '\(path)'.")
    }
    let url = URL(fileURLWithPath: path)
    return .async {
      await withCheckedContinuation { continuation in
        DispatchQueue.main.async {
          continuation.resume(returning: NSWorkspace.shared.open(url))
        }
      }
    }
  }

  static func revealInFileManager(path: String) throws {
    guard FileManager.default.fileExists(atPath: path) else {
      throw RuntimeError("Path does not exist: '\(path)'.")
    }
    let url = URL(fileURLWithPath: path)
    NSWorkspace.shared.activateFileViewerSelecting([url])
  }

  static func moveToTrash(path: String) throws -> any Promise<String> {
    guard FileManager.default.fileExists(atPath: path) else {
      throw RuntimeError("Path does not exist: '\(path)'.")
    }
    let url = URL(fileURLWithPath: path)
    return .async {
      try await withCheckedThrowingContinuation { continuation in
        DispatchQueue.main.async {
          var resultingURL: NSURL?
          do {
            try FileManager.default.trashItem(at: url, resultingItemURL: &resultingURL)
            continuation.resume(returning: resultingURL?.path ?? "")
          } catch {
            continuation.resume(throwing: error)
          }
        }
      }
    }
  }
}
