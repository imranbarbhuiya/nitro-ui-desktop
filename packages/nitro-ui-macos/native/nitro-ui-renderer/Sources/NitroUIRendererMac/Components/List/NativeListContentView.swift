internal import AppKit

final class NativeListContentView: FlippedView {
  weak var cell: NativeListCell?

  override func setFrameSize(_ newSize: NSSize) {
    let previousSize = frame.size
    super.setFrameSize(newSize)
    guard newSize != previousSize else { return }
    cell?.contentSizeChanged(from: previousSize, to: newSize)
  }
}
