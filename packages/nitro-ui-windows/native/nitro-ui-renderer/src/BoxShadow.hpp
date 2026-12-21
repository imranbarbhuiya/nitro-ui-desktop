// Box shadows of a container, drawn as iOS draws them (upstream's ShadowLayers.swift): each shadow is the view's
// rounded box, grown by its spread (shrunk for an inset), moved by its offset and blurred with a Gaussian of standard
// deviation blurRadius / 2, as CSS defines it. Drawn with Direct2D into bitmaps on the CPU, once per change of the
// shadows, the corners, the border, the fill's opacity or the display scale, and of the size only when the shadows
// cannot be nine-sliced: a shadow's sides are the same all along, so a bitmap of a small box with the same corners,
// whose middle row and column the image stretches, shows it at any larger size. Nothing runs per frame.
#pragma once

#include "WinUI.hpp"
#include <NitroUIRenderer/BoxShadowOptions.hpp>
#include <array>
#include <exception>
#include <optional>
#include <vector>
#include <wincodec.h>

namespace margelo::nitro::renderer::shadows {

/** The box the shadows belong to, in points. */
struct Box {
  double width = 0;
  double height = 0;
  /**
   The radius of the box's outer edge, at the corners in `rounded` (top left, top right, bottom right, bottom left), as
   set: not capped. As on iOS, the spread applies to it, and each shape caps its own radius at half its shorter side.
   */
  double radius = 0;
  std::array<bool, 4> rounded{true, true, true, true};
  /** The border, inside the outer edge: inset shadows are drawn inside it. */
  double borderWidth = 0;
  /** Pixels per point. */
  double scale = 1;
  /** The fill (and the border, if any) is opaque: it covers the outset shadows under the box, so they need no mask there. */
  bool opaqueFill = false;
};

/** How far a rectangle's edges lie inside a box's: its rect in a box of width w and height h is (left, top, w - right, h - bottom). */
struct Margins {
  double left = 0;
  double top = 0;
  double right = 0;
  double bottom = 0;
  bool operator==(const Margins&) const = default;
};

/** One shadow's silhouette and paint. */
struct Shape {
  Margins margins;
  /** Its corner radius, capped for the view's own size. */
  double radius = 0;
  /** The blur radius drawn (at most kMaxBlurRadius), and how far its blur reaches past the silhouette. */
  double blurRadius = 0;
  double reach = 0;
  double color = 0;
  /** An inset shadow whose silhouette is empty: it covers the whole box inside the border. */
  bool solid = false;
  bool operator==(const Shape&) const = default;
};

/**
 What a view's shadows draw: their shapes for a box of `width` by `height` points, the template. On an axis the
 shadows can be nine-sliced along (`slicedX`, `slicedY`), the template is the smallest box whose sides keep a stretch
 of the same pixels between the zones the corners and blurs vary in (`zone*`, in points from the box's edges); the
 view's bitmaps stretch that middle to the view's size. On the other axes the template is the view's own size. Two
 plans that compare equal draw the same bitmaps: a view redraws only when its plan changes.
 */
struct Plan {
  double width = 0;
  double height = 0;
  bool slicedX = false;
  bool slicedY = false;
  double zoneLeft = 0;
  double zoneTop = 0;
  double zoneRight = 0;
  double zoneBottom = 0;
  double scale = 1;
  std::array<bool, 4> rounded{true, true, true, true};
  /** The outset shadows, the first frontmost, and whether the box's own area is cut out of them (a fill that is not opaque). */
  std::vector<Shape> outset;
  bool knockout = true;
  /** The box's corner radius, capped, for the cut-out. */
  double boxRadius = 0;
  /** The inset shadows, the first frontmost, and the area inside the border they are drawn in. */
  std::vector<Shape> inset;
  double borderWidth = 0;
  double edgeRadius = 0;
  bool operator==(const Plan&) const = default;
};

/** Nothing for a view with no size: as on iOS, an empty box casts no shadow. */
std::optional<Plan> plan(const std::vector<BoxShadowOptions>& shadows, const Box& box);

/**
 A bitmap to show at (`left`, `top`) points from the box's top left corner. It is `width` by `height` points for a box
 of the plan's size; for a box larger by dw and dh it is `width + dw` by `height + dh`, the pixels between the grid's
 margins (`gridLeft`... in pixels) stretched, the margins kept.
 */
struct Drawn {
  winrt::com_ptr<IWICBitmap> bitmap;
  uint32_t pixelWidth = 0;
  uint32_t pixelHeight = 0;
  /** Pixels per point: the box's scale, or less for a bitmap too large to draw at it. */
  double scale = 1;
  double left = 0;
  double top = 0;
  double width = 0;
  double height = 0;
  uint32_t gridLeft = 0;
  uint32_t gridTop = 0;
  uint32_t gridRight = 0;
  uint32_t gridBottom = 0;
  /** The first shadow that could not be drawn, if one could not: the others are drawn. */
  std::exception_ptr error;
};

/**
 The outset shadows over a transparent background, the box's own area left clear unless its fill is opaque, as iOS
 masks them, so a translucent background shows what is behind the view rather than the shadow. Nothing when there are none.
 */
std::optional<Drawn> drawOutset(const Plan& plan);

/** The inset shadows, inside the box's border, over a transparent background: a bitmap the size of the box. */
std::optional<Drawn> drawInset(const Plan& plan);

/** The corner radius of a box grown by `spread` (shrunk when negative) from one of `radius`, as iOS computes it. */
double spreadRadius(double radius, double spread);

/** Throws std::invalid_argument unless the lengths are finite, the blur radius nonnegative and the color a 0xRRGGBBAA integer. */
void validate(const BoxShadowOptions& shadow);

/**
 The largest blur radius drawn: a Gaussian of standard deviation 500 points, four passes of Direct2D's largest (250),
 which add up as the root of the sum of their squares. A larger one is drawn as this.
 */
constexpr double kMaxBlurRadius = 1000;

} // namespace margelo::nitro::renderer::shadows
