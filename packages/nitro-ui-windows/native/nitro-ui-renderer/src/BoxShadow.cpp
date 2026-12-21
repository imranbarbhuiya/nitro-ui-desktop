#include "WinUI.hpp"
#include "BoxShadow.hpp"
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <d2d1_3.h>
#include <d2d1effects.h>
#include <stdexcept>
#include <string>

namespace margelo::nitro::renderer::shadows {

namespace {

  /** Direct2D's Gaussian blur takes a standard deviation of at most this; a larger one is drawn in several passes. */
  constexpr double kMaxDeviation = 250;
  /**
   What a uniform stretch is cut down to in a bitmap, in points: the middle of a sliced template, and what is left of
   any other. Wide enough for a few pixels at any density drawn.
   */
  constexpr double kMiddle = 16;

  void check(HRESULT result, const char* what) {
    if (FAILED(result)) {
      char code[16];
      std::snprintf(code, sizeof(code), "0x%08lx", static_cast<unsigned long>(result));
      throw std::runtime_error(std::string("Drawing a box shadow: ") + what + " failed (" + code + ").");
    }
  }

  /** The process's Direct2D factory, multithreaded as the image code's is. Kept until the process ends. */
  ID2D1Factory1& factory() {
    static ID2D1Factory1* const created = [] {
      ID2D1Factory1* result = nullptr;
      D2D1_FACTORY_OPTIONS options{};
      check(D2D1CreateFactory(D2D1_FACTORY_TYPE_MULTI_THREADED, __uuidof(ID2D1Factory1), &options, reinterpret_cast<void**>(&result)),
            "creating the Direct2D factory");
      return result;
    }();
    return *created;
  }

  struct Rect {
    double left = 0;
    double top = 0;
    double right = 0;
    double bottom = 0;
    double width() const {
      return right - left;
    }
    double height() const {
      return bottom - top;
    }
    bool empty() const {
      return !(width() > 0 && height() > 0);
    }
    Rect inset(double by) const {
      return {left + by, top + by, right - by, bottom - by};
    }
    Rect united(const Rect& other) const {
      return {std::min(left, other.left), std::min(top, other.top), std::max(right, other.right), std::max(bottom, other.bottom)};
    }
    D2D1_RECT_F d2d() const {
      return D2D1::RectF(static_cast<float>(left), static_cast<float>(top), static_cast<float>(right), static_cast<float>(bottom));
    }
  };

  Rect rectIn(const Margins& margins, double width, double height) {
    return {margins.left, margins.top, width - margins.right, height - margins.bottom};
  }

  /**
   `rect` with the corners in `rounded` (top left, top right, bottom right, bottom left) rounded to `radius`, capped at
   half its shorter side as Core Animation caps it. Null when the rect is empty.
   */
  winrt::com_ptr<ID2D1Geometry> roundedRect(const Rect& rect, double radius, const std::array<bool, 4>& rounded) {
    if (rect.empty()) {
      return nullptr;
    }
    const double r = std::max(0.0, std::min(radius, std::min(rect.width(), rect.height()) / 2));
    if (r == 0 || std::none_of(rounded.begin(), rounded.end(), [](bool corner) { return corner; })) {
      winrt::com_ptr<ID2D1RectangleGeometry> plain;
      check(factory().CreateRectangleGeometry(rect.d2d(), plain.put()), "making a rectangle");
      return plain.as<ID2D1Geometry>();
    }
    const auto at = [](double x, double y) { return D2D1::Point2F(static_cast<float>(x), static_cast<float>(y)); };
    const float size = static_cast<float>(r);
    const auto arc = [&](ID2D1GeometrySink& sink, double x, double y) {
      sink.AddArc(D2D1::ArcSegment(at(x, y), D2D1::SizeF(size, size), 0, D2D1_SWEEP_DIRECTION_CLOCKWISE, D2D1_ARC_SIZE_SMALL));
    };
    const double topLeft = rounded[0] ? r : 0;
    const double topRight = rounded[1] ? r : 0;
    const double bottomRight = rounded[2] ? r : 0;
    const double bottomLeft = rounded[3] ? r : 0;
    winrt::com_ptr<ID2D1PathGeometry> path;
    check(factory().CreatePathGeometry(path.put()), "making a path");
    winrt::com_ptr<ID2D1GeometrySink> sink;
    check(path->Open(sink.put()), "opening a path");
    sink->BeginFigure(at(rect.left + topLeft, rect.top), D2D1_FIGURE_BEGIN_FILLED);
    sink->AddLine(at(rect.right - topRight, rect.top));
    if (topRight > 0) {
      arc(*sink, rect.right, rect.top + topRight);
    }
    sink->AddLine(at(rect.right, rect.bottom - bottomRight));
    if (bottomRight > 0) {
      arc(*sink, rect.right - bottomRight, rect.bottom);
    }
    sink->AddLine(at(rect.left + bottomLeft, rect.bottom));
    if (bottomLeft > 0) {
      arc(*sink, rect.left, rect.bottom - bottomLeft);
    }
    sink->AddLine(at(rect.left, rect.top + topLeft));
    if (topLeft > 0) {
      arc(*sink, rect.left + topLeft, rect.top);
    }
    sink->EndFigure(D2D1_FIGURE_END_CLOSED);
    check(sink->Close(), "closing a path");
    return path.as<ID2D1Geometry>();
  }

  /** `rect` without `hole` (the whole rect when there is no hole). */
  winrt::com_ptr<ID2D1Geometry> without(const Rect& rect, const winrt::com_ptr<ID2D1Geometry>& hole) {
    winrt::com_ptr<ID2D1RectangleGeometry> outside;
    check(factory().CreateRectangleGeometry(rect.d2d(), outside.put()), "making a rectangle");
    if (hole == nullptr) {
      return outside.as<ID2D1Geometry>();
    }
    winrt::com_ptr<ID2D1PathGeometry> path;
    check(factory().CreatePathGeometry(path.put()), "making a path");
    winrt::com_ptr<ID2D1GeometrySink> sink;
    check(path->Open(sink.put()), "opening a path");
    check(outside->CombineWithGeometry(hole.get(), D2D1_COMBINE_MODE_EXCLUDE, nullptr, sink.get()), "cutting a shape out");
    check(sink->Close(), "closing a path");
    return path.as<ID2D1Geometry>();
  }

  D2D1_COLOR_F colorOf(double packed) {
    const auto value = static_cast<uint32_t>(static_cast<uint64_t>(packed));
    return D2D1::ColorF(static_cast<float>(value >> 24) / 255.0f, static_cast<float>((value >> 16) & 0xff) / 255.0f,
                        static_cast<float>((value >> 8) & 0xff) / 255.0f, static_cast<float>(value & 0xff) / 255.0f);
  }

  bool transparent(double packed) {
    return (static_cast<uint64_t>(packed) & 0xff) == 0;
  }

  /** How far past its shape a shadow blurred by `blurRadius` reaches, in points: iOS's padding, 4 standard deviations and a point. */
  double reach(double blurRadius) {
    return std::ceil(2 * blurRadius) + 1;
  }

  /** Template points to bitmap points: the uniform stretches drawn `removed` points shorter. */
  struct Compression {
    const Plan& plan;
    static double along(const std::vector<Cut>& cuts, double at) {
      double shift = 0;
      for (const auto& cut : cuts) {
        if (cut.start + cut.length <= at + 1e-9) {
          shift += cut.removed;
        }
      }
      return at - shift;
    }
    Rect operator()(const Rect& rect) const {
      return {along(plan.cutsX, rect.left), along(plan.cutsY, rect.top), along(plan.cutsX, rect.right), along(plan.cutsY, rect.bottom)};
    }
  };

  /**
   The runs of a bitmap's `pixels` columns (rows), starting at `origin` bitmap points, given the axis's cuts, and where
   its first pixel is in template points: the uniform stretches before it were drawn shorter.
   */
  std::vector<Segment> segmentsOf(const std::vector<Cut>& cuts, double origin, uint32_t pixels, double scale, double& realOrigin) {
    std::vector<Segment> segments;
    realOrigin = origin;
    uint32_t at = 0;
    double shift = 0;
    for (const auto& cut : cuts) {
      const double start = cut.start - shift;
      const double end = start + cut.length - cut.removed;
      shift += cut.removed;
      // Before the bitmap, or ending inside its first pixel: `origin` is rounded down to a whole pixel, so a stretch that
      // ends where the bitmap's shapes begin can end a part of a pixel past it. The bitmap still starts after it.
      if ((end - origin) * scale < 1 - 1e-6) {
        realOrigin += cut.removed;
        continue;
      }
      // The pixels wholly inside the stretch: those at its ends are shared with the runs beside it.
      const double first = std::max<double>(at, std::ceil((start - origin) * scale - 1e-6));
      const double last = std::min<double>(pixels, std::floor((end - origin) * scale + 1e-6));
      if (first >= pixels) {
        break;
      }
      if (last - first < 1) {
        continue;
      }
      if (first > at) {
        segments.push_back({static_cast<uint32_t>(first) - at});
      }
      segments.push_back({static_cast<uint32_t>(last - first), cut.removed, true, cut.middle});
      at = static_cast<uint32_t>(last);
    }
    if (at < pixels) {
      segments.push_back({pixels - at});
    }
    return segments;
  }

  /** A transparent bitmap covering `extent` (in bitmap points, relative to the box), and a context drawing into it in points. */
  struct Canvas {
    winrt::com_ptr<IWICBitmap> bitmap;
    winrt::com_ptr<ID2D1DeviceContext> context;
    winrt::com_ptr<ID2D1Image> target;
    uint32_t width = 0;
    uint32_t height = 0;
    double scale = 1;
    double left = 0;
    double top = 0;
    D2D1_MATRIX_3X2_F placement{};
    std::exception_ptr error;

    /** At `boxScale` pixels per point, less if it would pass the limits of canvasSize(). */
    Canvas(const Rect& extent, double boxScale, bool blurred) {
      const double density = std::max(boxScale, 0.01);
      // Two pixels more than the extent: it is rounded out to whole pixels at both ends.
      scale = canvasSize(extent.width() + 2 / density, extent.height() + 2 / density, density, blurred).scale;
      width = static_cast<uint32_t>(std::clamp(std::ceil(extent.right * scale) - std::floor(extent.left * scale), 1.0, kMaxSide));
      height = static_cast<uint32_t>(std::clamp(std::ceil(extent.bottom * scale) - std::floor(extent.top * scale), 1.0, kMaxSide));
      left = std::floor(extent.left * scale) / scale;
      top = std::floor(extent.top * scale) / scale;
      winrt::com_ptr<IWICImagingFactory> wic;
      check(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(wic.put())), "creating the WIC factory");
      check(wic->CreateBitmap(width, height, GUID_WICPixelFormat32bppPBGRA, WICBitmapCacheOnLoad, bitmap.put()), "creating a bitmap");
      const auto properties = D2D1::RenderTargetProperties(D2D1_RENDER_TARGET_TYPE_SOFTWARE,
                                                           D2D1::PixelFormat(DXGI_FORMAT_B8G8R8A8_UNORM, D2D1_ALPHA_MODE_PREMULTIPLIED), 96, 96);
      winrt::com_ptr<ID2D1RenderTarget> renderTarget;
      check(factory().CreateWicBitmapRenderTarget(bitmap.get(), properties, renderTarget.put()), "creating a render target");
      context = renderTarget.try_as<ID2D1DeviceContext>();
      if (context == nullptr) {
        throw std::runtime_error("Drawing a box shadow: this version of Windows has no Direct2D device context for bitmaps.");
      }
      const auto dpi = static_cast<float>(96 * scale);
      context->SetDpi(dpi, dpi);
      placement = D2D1::Matrix3x2F::Translation(static_cast<float>(-left), static_cast<float>(-top));
      context->BeginDraw();
      context->GetTarget(target.put());
      context->SetTransform(placement);
      context->Clear(D2D1::ColorF(0, 0, 0, 0));
    }

    /**
     Fills `shape` with `color`, blurred with a Gaussian of standard deviation `blurRadius / 2`. A deviation larger than
     Direct2D's largest is blurred in passes, which add up as the root of the sum of their squares. A shadow that fails
     is left out, the first failure kept in `error`: one bad value does not take the others with it.
     */
    void shadow(const winrt::com_ptr<ID2D1Geometry>& shape, double color, double blurRadius) {
      if (shape == nullptr) {
        return;
      }
      try {
        winrt::com_ptr<ID2D1SolidColorBrush> brush;
        check(context->CreateSolidColorBrush(colorOf(color), brush.put()), "creating a brush");
        if (blurRadius <= 0) {
          context->FillGeometry(shape.get(), brush.get());
          return;
        }
        // Recorded in the box's points, and placed once when the blurred result is drawn.
        winrt::com_ptr<ID2D1CommandList> recorded;
        check(context->CreateCommandList(recorded.put()), "recording a shape");
        context->SetTarget(recorded.get());
        context->SetTransform(D2D1::Matrix3x2F::Identity());
        context->FillGeometry(shape.get(), brush.get());
        context->SetTarget(target.get());
        context->SetTransform(placement);
        check(recorded->Close(), "recording a shape");
        const double deviation = blurRadius / 2;
        const int passes = static_cast<int>(std::ceil(std::pow(deviation / kMaxDeviation, 2) - 1e-9));
        const auto each = static_cast<float>(std::min(deviation / std::sqrt(std::max(passes, 1)), kMaxDeviation));
        winrt::com_ptr<ID2D1Effect> last;
        for (int pass = 0; pass < std::max(passes, 1); ++pass) {
          winrt::com_ptr<ID2D1Effect> blur;
          check(context->CreateEffect(CLSID_D2D1GaussianBlur, blur.put()), "creating a blur");
          if (last == nullptr) {
            blur->SetInput(0, recorded.get());
          } else {
            blur->SetInputEffect(0, last.get());
          }
          check(blur->SetValue(D2D1_GAUSSIANBLUR_PROP_STANDARD_DEVIATION, each), "setting the blur");
          check(blur->SetValue(D2D1_GAUSSIANBLUR_PROP_BORDER_MODE, D2D1_BORDER_MODE_SOFT), "setting the blur");
          check(blur->SetValue(D2D1_GAUSSIANBLUR_PROP_OPTIMIZATION, D2D1_GAUSSIANBLUR_OPTIMIZATION_QUALITY), "setting the blur");
          last = blur;
        }
        context->DrawImage(last.get());
      } catch (...) {
        context->SetTarget(target.get());
        context->SetTransform(placement);
        if (error == nullptr) {
          error = std::current_exception();
        }
      }
    }

    /** Draws what `draw` draws only inside `mask`. */
    template <typename Draw>
    void masked(const winrt::com_ptr<ID2D1Geometry>& mask, Draw&& draw) {
      if (mask == nullptr) {
        draw();
        return;
      }
      context->PushLayer(D2D1::LayerParameters1(D2D1::InfiniteRect(), mask.get()), nullptr);
      draw();
      context->PopLayer();
    }

    /** Ends the drawing and releases the context: the bitmap is all that is left, with the runs `plan`'s cuts make of it. */
    Drawn finish(const Plan& plan) {
      check(context->EndDraw(), "drawing");
      context->SetTarget(nullptr);
      target = nullptr;
      context = nullptr;
      Drawn drawn;
      drawn.bitmap = bitmap;
      drawn.pixelWidth = width;
      drawn.pixelHeight = height;
      drawn.scale = scale;
      drawn.columns = segmentsOf(plan.cutsX, left, width, scale, drawn.left);
      drawn.rows = segmentsOf(plan.cutsY, top, height, scale, drawn.top);
      drawn.error = error;
      return drawn;
    }
  };

  /**
   The uniform stretches of one axis of a template `size` points long whose bitmaps vary only in `before` and `after`
   (distances from its two sides), and the template's size: the smallest, in whole pixels, with the zones near both
   sides and a stretch between them when the view is larger than that, otherwise the view's.
   */
  std::vector<Cut> cutsOf(const std::vector<std::pair<double, double>>& before, const std::vector<std::pair<double, double>>& after, double size,
                          double scale, double& templateSize) {
    std::vector<Cut> cuts;
    templateSize = size;
    if (before.empty() && after.empty()) {
      return cuts;
    }
    double zoneBefore = 0;
    double zoneAfter = 0;
    for (const auto& span : before) {
      zoneBefore = std::max(zoneBefore, span.second);
    }
    for (const auto& span : after) {
      zoneAfter = std::max(zoneAfter, span.second);
    }
    const bool sliced = zoneBefore + zoneAfter + kMiddle < size;
    if (sliced) {
      // Whole pixels, as the view's frame is: the far side's zone then sits on the pixel grid as the view's edge does.
      templateSize = std::min(size, std::ceil((zoneBefore + zoneAfter + kMiddle) * scale - 1e-9) / scale);
    }
    std::vector<std::pair<double, double>> spans;
    for (const auto& span : before) {
      spans.push_back(span);
    }
    for (const auto& span : after) {
      spans.emplace_back(templateSize - span.second, templateSize - span.first);
    }
    std::sort(spans.begin(), spans.end());
    std::vector<std::pair<double, double>> merged;
    for (const auto& span : spans) {
      if (!merged.empty() && span.first <= merged.back().second) {
        merged.back().second = std::max(merged.back().second, span.second);
      } else {
        merged.push_back(span);
      }
    }
    for (size_t index = 1; index < merged.size(); ++index) {
      const double start = merged[index - 1].second;
      const double length = merged[index].first - start;
      const bool middle = sliced && start <= zoneBefore + 1e-9 && start + length >= templateSize - zoneAfter - 1e-9;
      const double removed = std::max(0.0, std::floor((length - kMiddle) * scale + 1e-9) / scale);
      if (middle || removed > 0) {
        cuts.push_back({start, length, removed, middle});
      }
    }
    return cuts;
  }

} // namespace

CanvasSize canvasSize(double width, double height, double scale, bool blurred) {
  double density = std::max(scale, 0.01);
  const double pixelsWide = std::max(width * density, 1.0);
  const double pixelsHigh = std::max(height * density, 1.0);
  double factor = std::min({1.0, kMaxSide / pixelsWide, kMaxSide / pixelsHigh});
  const double cap = blurred ? kMaxBlurredPixels : kMaxSharpPixels;
  if (pixelsWide * pixelsHigh > cap) {
    factor = std::min(factor, std::sqrt(cap / (pixelsWide * pixelsHigh)));
  }
  if (factor < 1) {
    // A little less than the share, for the rounding out at the edges.
    density *= factor * 0.999;
  }
  return {static_cast<uint32_t>(std::clamp(std::ceil(width * density), 1.0, kMaxSide)),
          static_cast<uint32_t>(std::clamp(std::ceil(height * density), 1.0, kMaxSide)), density};
}

double spreadRadius(double radius, double spread) {
  const double distance = std::abs(spread);
  if (radius >= distance) {
    return radius + spread;
  }
  const double ratio = radius / distance;
  const double correction = std::pow(1 - ratio, 3);
  return std::max(0.0, radius + spread * (1 - correction));
}

void validate(const BoxShadowOptions& shadow) {
  if (!std::isfinite(shadow.offsetX) || !std::isfinite(shadow.offsetY) || !std::isfinite(shadow.spreadDistance) || !std::isfinite(shadow.blurRadius) ||
      shadow.blurRadius < 0) {
    throw std::invalid_argument("Box shadows require finite lengths and a nonnegative blur radius.");
  }
  if (!(shadow.color >= 0 && shadow.color <= 4294967295.0 && std::floor(shadow.color) == shadow.color)) {
    throw std::invalid_argument("Shadow colors must be unsigned 0xRRGGBBAA integers.");
  }
}

std::optional<Plan> plan(const std::vector<BoxShadowOptions>& shadows, const Box& box) {
  const double width = box.width;
  const double height = box.height;
  if (!(width > 0 && height > 0)) {
    return std::nullopt;
  }
  Plan result;
  result.scale = box.scale;
  result.rounded = box.rounded;
  result.knockout = !box.opaqueFill;
  result.boxRadius = std::max(0.0, std::min(box.radius, std::min(width, height) / 2));
  const auto shapeFor = [&](const BoxShadowOptions& options, const Margins& margins, double radius) -> std::optional<Shape> {
    const Rect rect = rectIn(margins, width, height);
    if (transparent(options.color)) {
      return std::nullopt;
    }
    Shape shape;
    shape.margins = margins;
    shape.blurRadius = std::min(options.blurRadius, kMaxBlurRadius);
    shape.reach = reach(shape.blurRadius);
    shape.color = options.color;
    shape.solid = rect.empty();
    shape.radius = shape.solid ? 0 : std::max(0.0, std::min(radius, std::min(rect.width(), rect.height()) / 2));
    return shape;
  };
  // A sharp shape's edges on whole pixels of the view, as XAML's layout rounding puts a view's own (half away from zero,
  // so a shape moved by an offset keeps its size). An edge inside a pixel is drawn half covered in the bitmap, and where
  // the view sits at a fraction of a pixel, composing it spreads that half over two pixels: a smeared edge.
  const auto snapped = [&](const BoxShadowOptions& options, const Margins& margins) {
    if (!(box.scale > 0) || options.blurRadius * box.scale >= 1) {
      return margins;
    }
    const auto snap = [&](double margin) { return std::round(margin * box.scale) / box.scale; };
    return Margins{snap(margins.left), snap(margins.top), snap(margins.right), snap(margins.bottom)};
  };
  for (const auto& options : shadows) {
    if (options.inset) {
      continue;
    }
    const double spread = options.spreadDistance;
    const Margins margins{-spread + options.offsetX, -spread + options.offsetY, -spread - options.offsetX, -spread - options.offsetY};
    // An outset shadow whose silhouette is empty draws nothing.
    if (auto shape = shapeFor(options, snapped(options, margins), spreadRadius(box.radius, spread)); shape.has_value() && !shape->solid) {
      result.outset.push_back(*shape);
    }
  }
  const double border = box.borderWidth;
  const Rect edge = Rect{0, 0, width, height}.inset(border);
  if (!edge.empty()) {
    const double edgeRadius = std::max(box.radius - border, 0.0);
    result.borderWidth = border;
    result.edgeRadius = std::min(edgeRadius, std::min(edge.width(), edge.height()) / 2);
    for (const auto& options : shadows) {
      if (!options.inset) {
        continue;
      }
      // The shadow is cast by everything around the edge shrunk by the spread and moved by the offset.
      const double spread = options.spreadDistance;
      const Margins margins{border + spread + options.offsetX, border + spread + options.offsetY, border + spread - options.offsetX,
                            border + spread - options.offsetY};
      if (auto shape = shapeFor(options, snapped(options, margins), spreadRadius(edgeRadius, -spread)); shape.has_value()) {
        result.inset.push_back(*shape);
      }
    }
  }

  // Where the bitmaps vary, as spans of distances from the side each is measured from (left, top, right, bottom): near
  // a shape's edge and its corners, as far as its blur reaches, and near the cut-out's and the inset clip's. Past them,
  // every row (column) of pixels is the same.
  std::array<std::vector<std::pair<double, double>>, 4> varying;
  const auto vary = [&](const Margins& margins, double radius, double reach) {
    const std::array<double, 4> from{margins.left, margins.top, margins.right, margins.bottom};
    for (size_t side = 0; side < 4; ++side) {
      varying[side].emplace_back(from[side] - reach, from[side] + radius + reach);
    }
  };
  for (const auto& shape : result.outset) {
    vary(shape.margins, shape.radius, shape.reach);
  }
  // Sharp edges vary over their antialiased pixels: a point either side covers them at any density.
  if (result.knockout && !result.outset.empty()) {
    vary({}, result.boxRadius, 1);
  }
  if (!result.inset.empty()) {
    // The inset bitmap starts and ends at the box's sides: no stretch runs past them.
    vary({}, 0, 1);
    vary({border, border, border, border}, result.edgeRadius, 1);
    for (const auto& shape : result.inset) {
      if (!shape.solid) {
        vary(shape.margins, shape.radius, shape.reach);
      }
    }
  }
  result.cutsX = cutsOf(varying[0], varying[2], width, box.scale, result.width);
  result.cutsY = cutsOf(varying[1], varying[3], height, box.scale, result.height);
  return result;
}

std::optional<Drawn> drawOutset(const Plan& plan) {
  if (plan.outset.empty()) {
    return std::nullopt;
  }
  const double width = plan.width;
  const double height = plan.height;
  const Compression compressed{plan};
  std::optional<Rect> extent;
  bool blurred = false;
  for (const auto& shape : plan.outset) {
    const Rect reached = compressed(rectIn(shape.margins, width, height)).inset(-shape.reach);
    extent = extent.has_value() ? extent->united(reached) : reached;
    blurred = blurred || shape.blurRadius > 0;
  }
  Canvas canvas(*extent, plan.scale, blurred);
  // The box itself stays clear, as on iOS: a translucent background shows what is behind the view. An opaque one covers
  // it, and the shadows go on under it: two antialiased edges on one curve would leave a faint seam at the corners.
  const auto mask = plan.knockout ? without(*extent, roundedRect(compressed({0, 0, width, height}), plan.boxRadius, plan.rounded)) : nullptr;
  canvas.masked(mask, [&] {
    // The first shadow is frontmost.
    for (auto shape = plan.outset.rbegin(); shape != plan.outset.rend(); ++shape) {
      canvas.shadow(roundedRect(compressed(rectIn(shape->margins, width, height)), shape->radius, plan.rounded), shape->color, shape->blurRadius);
    }
  });
  return canvas.finish(plan);
}

std::optional<Drawn> drawInset(const Plan& plan) {
  if (plan.inset.empty()) {
    return std::nullopt;
  }
  const double width = plan.width;
  const double height = plan.height;
  const Compression compressed{plan};
  const Rect bounds = compressed({0, 0, width, height});
  const Rect edge = compressed(Rect{0, 0, width, height}.inset(plan.borderWidth));
  bool blurred = false;
  for (const auto& shape : plan.inset) {
    blurred = blurred || shape.blurRadius > 0;
  }
  Canvas canvas(bounds, plan.scale, blurred);
  canvas.masked(roundedRect(edge, plan.edgeRadius, plan.rounded), [&] {
    for (auto shape = plan.inset.rbegin(); shape != plan.inset.rend(); ++shape) {
      const Rect exterior = edge.inset(-shape->reach);
      const auto silhouette = shape->solid ? nullptr : roundedRect(compressed(rectIn(shape->margins, width, height)), shape->radius, plan.rounded);
      canvas.shadow(without(exterior, silhouette), shape->color, shape->blurRadius);
    }
  });
  return canvas.finish(plan);
}

} // namespace margelo::nitro::renderer::shadows
