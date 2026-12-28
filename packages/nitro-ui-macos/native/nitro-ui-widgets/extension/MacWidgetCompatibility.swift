internal import SwiftUI
internal import WidgetKit

/// Stands in for `ContainerBackgroundPlacement`, which macOS 13 doesn't have, so nitro-ui-widgets' own sources compile
/// unchanged on macOS.
enum MacWidgetPlacement {
  case widget
}

extension View {
  /// `#available(iOS 17.0, *)` is always true on macOS, so this also covers macOS 13, which has no container background.
  @ViewBuilder
  func containerBackground(_ color: Color, for placement: MacWidgetPlacement) -> some View {
    if #available(macOS 14.0, *) {
      self.containerBackground(color, for: ContainerBackgroundPlacement.widget)
    } else {
      self
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .padding()
        .background(color)
    }
  }
}
