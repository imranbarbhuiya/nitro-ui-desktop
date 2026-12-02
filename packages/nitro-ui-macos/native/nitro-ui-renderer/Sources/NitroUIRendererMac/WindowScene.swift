public import AppKit

public final class MacWindowScene {
  public let title: String
  public let defaultContentSize: CGSize
  internal var managedWindows: [NSWindow] = []

  public init(
    title: String = "NitroUI",
    defaultContentSize: CGSize = CGSize(width: 640, height: 480)
  ) {
    self.title = title
    self.defaultContentSize = defaultContentSize
  }

  public func clearManagedWindows() {
    managedWindows.removeAll()
  }
}

public protocol WindowScene {
  var scene: MacWindowScene { get }
}
