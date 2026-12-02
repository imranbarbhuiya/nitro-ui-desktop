internal import AppKit
internal import NitroModules

protocol ScrollViewContent: View {}

final class HybridScrollViewContent: HybridScrollViewContentSpec, ScrollViewContent {
  typealias AllowedChildrenType = any View

  let view = FlippedView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  func setFrame(frame: Frame) throws {
    guard let parent, let scrollView = parent.view as? NitroScrollView else {
      throw RuntimeError("<ScrollViewContent> must be the direct and only child of <ScrollView>!")
    }
    let rect = NSRect(x: frame.x, y: frame.y, width: frame.width, height: frame.height)
    NitroAnimationContext.performWithoutImplicitAnimations {
      self.view.frame = rect
      self.view.applyNitroTransform()
    }
    scrollView.updateAdjustedContentInsets()
  }
}
