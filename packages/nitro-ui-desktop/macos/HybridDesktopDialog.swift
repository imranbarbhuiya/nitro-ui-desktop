internal import AppKit
internal import Foundation
internal import NitroModules
internal import UniformTypeIdentifiers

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

  private static func parentNSWindow(from parentWindow: (any HybridNativeDesktopWindowSpec)?) -> NSWindow? {
    return (parentWindow as? HybridDesktopWindow)?.nativeWindow
  }

  static func showOpenDialog(
    options: OpenDialogOptions,
    parentWindow: (any HybridNativeDesktopWindowSpec)?
  ) throws -> any Promise<OpenDialogResult> {
    let hostWindow = parentNSWindow(from: parentWindow)
    return .async {
      await withCheckedContinuation { continuation in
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
    parentWindow: (any HybridNativeDesktopWindowSpec)?
  ) throws -> any Promise<SaveDialogResult> {
    let hostWindow = parentNSWindow(from: parentWindow)
    return .async {
      await withCheckedContinuation { continuation in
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
    parentWindow: (any HybridNativeDesktopWindowSpec)?
  ) throws -> any Promise<MessageBoxResult> {
    let hostWindow = parentNSWindow(from: parentWindow)
    return .async {
      await withCheckedContinuation { continuation in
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

          let buttonIndexFromResponse: (NSApplication.ModalResponse) -> Double = { response in
            let base = NSApplication.ModalResponse.alertFirstButtonReturn.rawValue
            let index = response.rawValue - base
            return Double(max(0, index))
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
