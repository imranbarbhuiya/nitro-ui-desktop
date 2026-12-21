// Box shadows of a container, drawn as iOS draws them (upstream's ShadowLayers.swift): each shadow is the view's
// rounded box, grown by its spread (shrunk for an inset), moved by its offset and blurred with a Gaussian of standard
// deviation blurRadius / 2, as CSS defines it. Drawn with Direct2D into bitmaps on the CPU, once per change of the
// shadows, the corners, the border, the fill's opacity or the display scale, and of the size only when the shadows
// cannot be sliced along it. A bitmap varies only near the edges and corners of the shapes it is made of: between
// them, every row (column) of pixels is the same all along. Those stretches are drawn short and stretched back by the
// images that show the bitmap, so a view's bitmaps hold its corners and edges, not its area: a resize stretches the one
// between the box's sides, and a spread of thousands of points costs a few pixels. Nothing runs per frame.
#pragma once

#include "WinUI.hpp"
#include <NitroUIRenderer/BoxShadowOptions.hpp>
#include <array>
#include <cstdint>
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
 A stretch of the template along one axis where every row (column) of pixels is the same: the bitmap holds it
 `removed` points shorter than the template, and the images showing it stretch it back. The `middle` one lies between
 the zones near the box's two sides, and also takes the difference between the view's size and the template's.
 */
struct Cut {
  /** In template points from the box's top left corner. */
  double start = 0;
  double length = 0;
  /** A whole number of pixels at the plan's scale, so that what follows it stays on the pixel grid. */
  double removed = 0;
  bool middle = false;
  bool operator==(const Cut&) const = default;
};

/**
 What a view's shadows draw: their shapes for a box of `width` by `height` points, the template. On an axis with a
 middle cut, the template is the smallest box, in whole pixels, whose zones near its sides (where the corners and blurs
 vary) are kept with a stretch between them; the view's images stretch that middle to the view's size. On the other
 axes the template is the view's own size. Two plans that compare equal draw the same bitmaps: a view redraws only
 when its plan changes, and views with equal plans share their bitmaps.
 */
struct Plan {
  double width = 0;
  double height = 0;
  /** The uniform stretches along each axis, in order. */
  std::vector<Cut> cutsX;
  std::vector<Cut> cutsY;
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

/** A run of a bitmap's columns (rows): kept as they are, or stretched by `extra` points (and by the view's growth for the middle). */
struct Segment {
  uint32_t pixels = 0;
  double extra = 0;
  bool stretched = false;
  bool middle = false;
};

/**
 A bitmap to show with its top left corner at (`left`, `top`) points from the box's, its columns and rows in runs that
 the images keep or stretch: shown for a box dw and dh points larger than the plan's, a stretched run is `extra` points
 longer than its pixels, and the middle one dw (dh) points more.
 */
struct Drawn {
  winrt::com_ptr<IWICBitmap> bitmap;
  uint32_t pixelWidth = 0;
  uint32_t pixelHeight = 0;
  /** Pixels per point: the box's scale, or less for a bitmap too large to draw at it. */
  double scale = 1;
  double left = 0;
  double top = 0;
  std::vector<Segment> columns;
  std::vector<Segment> rows;
  /** The first shadow that could not be drawn, if one could not: the others are drawn. */
  std::exception_ptr error;
};

/**
 The outset shadows over a transparent background, the box's own area left clear unless its fill is opaque, as iOS
 masks them, so a translucent background shows what is behind the view rather than the shadow. Nothing when there are none.
 */
std::optional<Drawn> drawOutset(const Plan& plan);

/** The inset shadows, inside the box's border, over a transparent background: a bitmap the size of the template. */
std::optional<Drawn> drawInset(const Plan& plan);

/** The corner radius of a box grown by `spread` (shrunk when negative) from one of `radius`, as iOS computes it. */
double spreadRadius(double radius, double spread);

/** Throws std::invalid_argument unless the lengths are finite, the blur radius nonnegative and the color a 0xRRGGBBAA integer. */
void validate(const BoxShadowOptions& shadow);

/** A bitmap's size in pixels and its density, in pixels per point. */
struct CanvasSize {
  uint32_t width = 0;
  uint32_t height = 0;
  double scale = 1;
};
/**
 The bitmap for `width` by `height` points at `scale` pixels per point, its density lowered as far as needed to stay
 within kMaxSide a side and kMaxBlurredPixels (`blurred`) or kMaxSharpPixels in all.
 */
CanvasSize canvasSize(double width, double height, double scale, bool blurred);

/**
 The largest blur radius drawn: a Gaussian of standard deviation 500 points, four passes of Direct2D's largest (250),
 which add up as the root of the sum of their squares. A larger one is drawn as this.
 */
constexpr double kMaxBlurRadius = 1000;
/** No bitmap side is longer: the largest texture Direct3D feature level 11 hardware takes. */
constexpr double kMaxSide = 16384;
/** A bitmap with a blurred shadow past this many pixels (32 MiB) is drawn at a lower density: blurred, it loses little. */
constexpr double kMaxBlurredPixels = 8.0 * 1024 * 1024;
/**
 A bitmap of sharp shadows only past this many pixels (64 MiB) is drawn at a lower density too, softening its edges.
 With their uniform stretches cut out, the bitmaps of a view come near it only with many shadows whose edges are far apart.
 */
constexpr double kMaxSharpPixels = 16.0 * 1024 * 1024;

} // namespace margelo::nitro::renderer::shadows
