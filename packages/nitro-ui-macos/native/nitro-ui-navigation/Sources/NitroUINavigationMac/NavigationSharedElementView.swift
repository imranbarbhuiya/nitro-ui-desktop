internal import AppKit
internal import NitroUIRenderer

final class NavigationSharedElementView: FlippedView {
  var sharedElementId: String? {
    didSet {
      identifier = sharedElementId.map { NSUserInterfaceItemIdentifier("NitroSharedElement:\($0)") }
    }
  }

  static func findElement(in root: NSView, id: String) -> NSView? {
    if root.isHidden { return nil }
    if let marker = root as? NavigationSharedElementView, marker.sharedElementId == id {
      let children = marker.subviews
      guard children.count == 1, let child = children.first else { return nil }
      guard !child.isHidden, !child.bounds.isEmpty else { return nil }
      return child
    }

    for child in root.subviews {
      if child.nextResponder is NSViewController { continue }
      if let element = findElement(in: child, id: id) {
        return element
      }
    }
    return nil
  }
}
