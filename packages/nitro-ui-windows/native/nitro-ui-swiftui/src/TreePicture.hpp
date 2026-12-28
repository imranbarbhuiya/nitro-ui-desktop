// Draws a SwiftUI view tree with Direct2D and DirectWrite, without a window. It follows SwiftUI's layout: a parent
// proposes a size, the child picks its own, and the parent places it. Modifiers apply in `SwiftUIModifiers`' order.
#pragma once

#include "ImagePixels.hpp"
#include <NitroUISwiftUI/HybridSwiftUITreeSpec.hpp>
#include <optional>
#include <string>
#include <vector>

namespace margelo::nitro::swiftui {

struct PictureOptions {
  /** In points. */
  double width = 0;
  double height = 0;
  /** Pixels per point. */
  double scale = 1;
  bool dark = false;
  /** Draws bars in place of text and symbols, for a widget that has no data yet. */
  bool redacted = false;
  /** Milliseconds since the Unix epoch, for dates relative to now. */
  double now = 0;
};

/** Where a `Link` drew its label, in points. */
struct PictureLink {
  double x = 0;
  double y = 0;
  double width = 0;
  double height = 0;
  std::string url;
};

struct TreePicture {
  renderer::images::SharedPixels pixels;
  /** In drawing order. */
  std::vector<PictureLink> links;
  /** All text in the tree, for screen readers. */
  std::string text;
  /** Whether a color differs between light and dark. */
  bool themed = false;
  /** When a relative date next reads differently, in milliseconds since the Unix epoch. */
  std::optional<double> changesAt;
};

TreePicture drawTree(HybridSwiftUITreeSpec& tree, const PictureOptions& options);

/**
 A color as 0xRRGGBBAA: `#RRGGBB`, `#RRGGBBAA` or a semantic name. An unknown name is clear, as on iOS. Sets `themed`
 when the color differs between light and dark.
 */
uint32_t resolveColor(const std::string& name, bool dark, bool& themed);

} // namespace margelo::nitro::swiftui
