internal import AppKit
public import SwiftUI

/// The iOS system colors nitro-ui-swiftui and nitro-ui-widgets name, so their own sources compile unchanged on macOS.
public enum MacSystemColor {
  case tertiaryLabel
  case systemBackground
}

extension Color {
  public init(uiColor: MacSystemColor) {
    switch uiColor {
    case .tertiaryLabel: self.init(nsColor: .tertiaryLabelColor)
    case .systemBackground: self.init(nsColor: .windowBackgroundColor)
    }
  }
}
