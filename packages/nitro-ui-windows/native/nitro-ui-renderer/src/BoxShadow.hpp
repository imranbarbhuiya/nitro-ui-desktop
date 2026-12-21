// Box shadows of a container, drawn as iOS draws them (upstream's ShadowLayers.swift): each shadow is the view's
// rounded box, grown by its spread (shrunk for an inset), moved by its offset and blurred with a Gaussian of standard
// deviation blurRadius / 2, as CSS defines it. Drawn with Direct2D into bitmaps on the CPU, once per change of the
// shadows, the size, the corners, the border or the display scale: nothing runs per frame.
#pragma once

#include "ImagePixels.hpp"
#include <NitroUIRenderer/BoxShadowOptions.hpp>
#include <array>
#include <optional>
#include <vector>

namespace margelo::nitro::renderer::shadows {

/** The box the shadows belong to, in points. */
struct Box {
  double width = 0;
  double height = 0;
  /** The radius of the box's outer edge, at the corners in `rounded` (top left, top right, bottom right, bottom left). */
  double radius = 0;
  std::array<bool, 4> rounded{true, true, true, true};
  /** The border, inside the outer edge: inset shadows are drawn inside it. */
  double borderWidth = 0;
  /** Pixels per point. */
  double scale = 1;
  bool operator==(const Box&) const = default;
};

/** A bitmap to show at (`left`, `top`) relative to the box's top left corner, `width` by `height` points. */
struct Drawn {
  images::SharedPixels pixels;
  double left = 0;
  double top = 0;
  double width = 0;
  double height = 0;
};

/**
 The outset shadows of `shadows` (the first frontmost) over a transparent background, with the box's own area left
 clear, as iOS masks it, so a translucent background shows what is behind the view rather than the shadow. Nothing
 when there are none or none can be seen.
 */
std::optional<Drawn> drawOutset(const std::vector<BoxShadowOptions>& shadows, const Box& box);

/** The inset shadows of `shadows`, inside the box's border, over a transparent background: a bitmap the size of the box. */
std::optional<Drawn> drawInset(const std::vector<BoxShadowOptions>& shadows, const Box& box);

/** The corner radius of a box grown by `spread` (shrunk when negative) from one of `radius`, as iOS computes it. */
double spreadRadius(double radius, double spread);

/** Throws std::invalid_argument unless the lengths are finite, the blur radius nonnegative and the color a 0xRRGGBBAA integer. */
void validate(const BoxShadowOptions& shadow);

} // namespace margelo::nitro::renderer::shadows
