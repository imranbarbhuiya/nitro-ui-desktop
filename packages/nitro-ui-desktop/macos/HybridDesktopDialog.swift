internal import AppKit
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer
internal import UniformTypeIdentifiers

/// Resumes a continuation at most once: AppKit can report the end of a sheet again when its
/// window closes while the sheet is ending.
private final class ResumeOnce<Value> {
  private var continuation: CheckedContinuation<Value, Never>?

  init(_ continuation: CheckedContinuation<Value, Never>) {
    self.continuation = continuation
  }

  func resume(returning value: Value) {
    continuation?.resume(returning: value)
    continuation = nil
  }
}

final class HybridDesktopDialog: HybridNativeDesktopDialogSpec {
  private static func contentTypes(from filters: [FileFilter]?) -> [UTType] {
    guard let filters else { return [] }
    var types: [UTType] = []
    for filter in filters {
      for ext in filter.extensions {
        let cleaned = ext.trimmingCharacters(in: CharacterSet(charactersIn: ". "))
        if cleaned == "*" || cleaned.isEmpty { continue }
        if let utType = UTType(filenameExtension: cleaned) {
          types.append(utType)
        }
      }
    }
    return types
  }

  /// The window a dialog attaches to as a sheet: `parentWindow`, else the window showing `parentView`.
  private static func hostWindow(
    parentWindow: (any HybridNativeDesktopWindowSpec)?,
    parentView: (any HybridViewSpec)?
  ) -> NSWindow? {
    return (parentWindow as? HybridDesktopWindow)?.nativeWindow ?? parentView?.view.window
  }

  static func showOpenDialog(
    options: OpenDialogOptions,
    parentWindow: (any HybridNativeDesktopWindowSpec)?,
    parentView: (any HybridViewSpec)?
  ) throws -> any Promise<OpenDialogResult> {
    let hostWindow = hostWindow(parentWindow: parentWindow, parentView: parentView)
    return .async {
      await withCheckedContinuation { checkedContinuation in
        let continuation = ResumeOnce(checkedContinuation)
        DispatchQueue.main.async {
          let panel = NSOpenPanel()
          if let title = options.title { panel.title = title }
          if let message = options.message { panel.message = message }
          if let defaultPath = options.defaultPath, !defaultPath.isEmpty {
            panel.directoryURL = URL(fileURLWithPath: defaultPath)
          }
          panel.canChooseFiles = options.canChooseFiles ?? true
          panel.canChooseDirectories = options.canChooseDirectories ?? false
          panel.allowsMultipleSelection = options.allowsMultipleSelection ?? false
          let allowed = Self.contentTypes(from: options.filters)
          if !allowed.isEmpty {
            panel.allowedContentTypes = allowed
          }

          let finish: (NSApplication.ModalResponse) -> Void = { response in
            if response == .OK {
              continuation.resume(returning: OpenDialogResult(canceled: false, paths: panel.urls.map(\.path)))
            } else {
              continuation.resume(returning: OpenDialogResult(canceled: true, paths: []))
            }
          }

          if let hostWindow {
            panel.beginSheetModal(for: hostWindow, completionHandler: finish)
          } else {
            panel.begin(completionHandler: finish)
          }
        }
      }
    }
  }

  static func showSaveDialog(
    options: SaveDialogOptions,
    parentWindow: (any HybridNativeDesktopWindowSpec)?,
    parentView: (any HybridViewSpec)?
  ) throws -> any Promise<SaveDialogResult> {
    let hostWindow = hostWindow(parentWindow: parentWindow, parentView: parentView)
    return .async {
      await withCheckedContinuation { checkedContinuation in
        let continuation = ResumeOnce(checkedContinuation)
        DispatchQueue.main.async {
          let panel = NSSavePanel()
          if let title = options.title { panel.title = title }
          if let message = options.message { panel.message = message }
          if let defaultPath = options.defaultPath, !defaultPath.isEmpty {
            panel.directoryURL = URL(fileURLWithPath: defaultPath)
          }
          if let defaultFileName = options.defaultFileName, !defaultFileName.isEmpty {
            panel.nameFieldStringValue = defaultFileName
          }
          let allowed = Self.contentTypes(from: options.filters)
          if !allowed.isEmpty {
            panel.allowedContentTypes = allowed
          }

          let finish: (NSApplication.ModalResponse) -> Void = { response in
            if response == .OK, let url = panel.url {
              continuation.resume(returning: SaveDialogResult(canceled: false, path: url.path))
            } else {
              continuation.resume(returning: SaveDialogResult(canceled: true, path: nil))
            }
          }

          if let hostWindow {
            panel.beginSheetModal(for: hostWindow, completionHandler: finish)
          } else {
            panel.begin(completionHandler: finish)
          }
        }
      }
    }
  }

  static func showMessageBox(
    options: MessageBoxOptions,
    parentWindow: (any HybridNativeDesktopWindowSpec)?,
    parentView: (any HybridViewSpec)?
  ) throws -> any Promise<MessageBoxResult> {
    let hostWindow = hostWindow(parentWindow: parentWindow, parentView: parentView)
    return .async {
      await withCheckedContinuation { checkedContinuation in
        let continuation = ResumeOnce(checkedContinuation)
        DispatchQueue.main.async {
          let alert = NSAlert()
          alert.messageText = options.title
          alert.informativeText = options.message ?? ""
          switch options.style ?? .info {
          case .info: alert.alertStyle = .informational
          case .warning: alert.alertStyle = .warning
          case .critical: alert.alertStyle = .critical
          }

          let buttonTitles = options.buttons ?? []
          if buttonTitles.isEmpty {
            alert.addButton(withTitle: "OK")
          } else {
            for title in buttonTitles {
              alert.addButton(withTitle: title)
            }
          }

          // -1 when the alert ends without a button, for example because its window closed.
          let buttonIndexFromResponse: (NSApplication.ModalResponse) -> Double = { response in
            let index = response.rawValue - NSApplication.ModalResponse.alertFirstButtonReturn.rawValue
            return index >= 0 && index < alert.buttons.count ? Double(index) : -1
          }

          if let hostWindow {
            alert.beginSheetModal(for: hostWindow) { response in
              continuation.resume(returning: MessageBoxResult(buttonIndex: buttonIndexFromResponse(response)))
            }
          } else {
            let response = alert.runModal()
            continuation.resume(returning: MessageBoxResult(buttonIndex: buttonIndexFromResponse(response)))
          }
        }
      }
    }
  }
}
