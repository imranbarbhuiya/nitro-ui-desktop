package import Foundation
package import WidgetKit
internal import NitroModules

final class HybridWidgets: HybridWidgetsSpec {
  static func reloadTimelines(kind: String) throws {
    WidgetCenter.shared.reloadTimelines(ofKind: kind)
  }

  static func reloadAllTimelines() throws {
    WidgetCenter.shared.reloadAllTimelines()
  }

  static func saveTimeline(kind: String, family: WidgetFamily, json: String) throws {
    try SavedTimelines.save(json, kind: kind, family: family)
  }

  static func getSavedTimeline(kind: String, family: WidgetFamily) throws -> String? {
    return try SavedTimelines.read(kind: kind, family: family)
  }

  static func getAppGroup() throws -> String? {
    return WidgetStore.appGroup
  }

  static func setData(kind: String, json: String) throws {
    try WidgetStore.current().write(json, kind: kind)
    WidgetCenter.shared.reloadTimelines(ofKind: kind)
  }

  static func getData(kind: String) throws -> String? {
    return try WidgetStore.current().read(kind: kind)
  }

  static func removeData(kind: String) throws {
    try WidgetStore.current().remove(kind: kind)
    WidgetCenter.shared.reloadTimelines(ofKind: kind)
  }

  static func getPlacedWidgets() throws -> any Promise<[PlacedWidget]> {
    let promise: any Promise<[PlacedWidget]> = .pending()
    WidgetCenter.shared.getCurrentConfigurations { result in
      switch result {
      case .success(let configurations):
        promise.resolve(result: configurations.map { PlacedWidget(kind: $0.kind, family: WidgetFamily($0.family)) })
      case .failure(let error):
        promise.reject(error: error)
      }
    }
    return promise
  }
}

/// The data the app shares with its widget extension, one JSON file per widget kind.
///
/// macOS only opens an App Group's container to apps signed by the team that owns it, which leaves out local builds.
/// So without `appGroup` in macos/config.json the files live in the app's Application Support directory, and
/// `nitro-ui-macos build` gives the sandboxed extension read access to that directory alone.
package struct WidgetStore {
  let directory: URL

  /// The App Group from macos/config.json, which the build writes into both Info.plist files.
  package static let appGroup: String? = infoValue("NitroUIAppGroup")

  package static func current() throws -> WidgetStore {
    if let appGroup {
      guard let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup) else {
        throw WidgetStoreError(description: "Could not open the App Group \(appGroup). Sign the app with the team that owns it.")
      }
      return WidgetStore(directory: container.appendingPathComponent("NitroWidgets", isDirectory: true))
    }
    guard let path = infoValue("NitroUIWidgetData") else {
      throw WidgetStoreError(description: "This app has no widgets. Add a *.widget.tsx file, then build the app again with nitro-ui-macos.")
    }
    return WidgetStore(directory: userHome().appendingPathComponent(path, isDirectory: true))
  }

  func write(_ json: String, kind: String) throws {
    do {
      try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
      try Data(json.utf8).write(to: try file(kind), options: .atomic)
    } catch let error as CocoaError where error.code == .fileWriteNoPermission {
      if Self.appGroup != nil {
        throw WidgetStoreError(description: "macOS denied access to the App Group \(Self.appGroup ?? ""). Its name must start with your Team ID, and the app must be signed by that team.")
      }
      throw WidgetStoreError(description: "Could not write widget data to \(directory.path). A sandboxed app needs appGroup in macos/config.json, and widgets can only read data.")
    }
  }

  func read(kind: String) throws -> String? {
    do {
      return try String(contentsOf: try file(kind), encoding: .utf8)
    } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
      return nil
    }
  }

  func remove(kind: String) throws {
    do {
      try FileManager.default.removeItem(at: try file(kind))
    } catch let error as CocoaError where error.code == .fileNoSuchFile {
      return
    }
  }

  /// Kinds come from JavaScript, so anything that could leave the directory is escaped.
  private func file(_ kind: String) throws -> URL {
    guard let name = kind.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-_"))), !name.isEmpty else {
      throw WidgetStoreError(description: "\"\(kind)\" is not a valid widget kind.")
    }
    return directory.appendingPathComponent("\(name).json", isDirectory: false)
  }

  private static func infoValue(_ key: String) -> String? {
    guard let value = Bundle.main.object(forInfoDictionaryKey: key) as? String, !value.isEmpty else { return nil }
    return value
  }

  /// The user's home directory. In the sandboxed extension, `NSHomeDirectory()` is the extension's own container.
  private static func userHome() -> URL {
    guard let entry = getpwuid(getuid()), let path = entry.pointee.pw_dir else {
      return FileManager.default.homeDirectoryForCurrentUser
    }
    return URL(fileURLWithPath: String(cString: path), isDirectory: true)
  }
}

package struct WidgetStoreError: Error, CustomStringConvertible {
  package let description: String
}

extension WidgetFamily {
  /// Maps WidgetKit's family. Shared by the app, which reads placed widgets, and the extension.
  package init(_ family: WidgetKit.WidgetFamily) {
    switch family {
    case .systemSmall: self = .small
    case .systemMedium: self = .medium
    case .systemLarge: self = .large
    case .systemExtraLarge: self = .extralarge
    case .accessoryCircular: self = .accessorycircular
    case .accessoryRectangular: self = .accessoryrectangular
    case .accessoryInline: self = .accessoryinline
    default: self = .small
    }
  }
}
