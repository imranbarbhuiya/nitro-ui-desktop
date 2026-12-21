#include "WinUI.hpp"
#include "BoxShadow.hpp"
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <d2d1_3.h>
#include <d2d1effects.h>
#include <stdexcept>
#include <string>
#include <wincodec.h>

namespace margelo::nitro::renderer::shadows {

namespace {

  /** A bitmap past this many pixels is drawn at a lower density: a box shadow is blurred, and memory is not unlimited. */
  constexpr double kMaxPixels = 8.0 * 1024 * 1024;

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
    Rect offset(double x, double y) const {
      return {left + x, top + y, right + x, bottom + y};
    }
    Rect united(const Rect& other) const {
      return {std::min(left, other.left), std::min(top, other.top), std::max(right, other.right), std::max(bottom, other.bottom)};
    }
    D2D1_RECT_F d2d() const {
      return D2D1::RectF(static_cast<float>(left), static_cast<float>(top), static_cast<float>(right), static_cast<float>(bottom));
    }
  };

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

  /** How far past its shape a shadow blurred by `blurRadius` reaches, in points: iOS's padding, 4 shadow radii and a point. */
  double reach(double blurRadius) {
    return std::ceil(2 * blurRadius) + 1;
  }

  /** A transparent bitmap covering `extent` (in points, relative to the box) at the box's scale, and a context drawing into it in points. */
  struct Canvas {
    winrt::com_ptr<IWICImagingFactory> wic;
    winrt::com_ptr<IWICBitmap> bitmap;
    winrt::com_ptr<ID2D1DeviceContext> context;
    winrt::com_ptr<ID2D1Image> target;
    uint32_t width = 0;
    uint32_t height = 0;
    double scale = 1;
    double left = 0;
    double top = 0;
    D2D1_MATRIX_3X2_F placement{};

    Canvas(const Rect& extent, double boxScale) {
      scale = std::max(boxScale, 0.01);
      auto pixelsOf = [&](double density) {
        return std::pair<double, double>{std::ceil(extent.right * density) - std::floor(extent.left * density),
                                         std::ceil(extent.bottom * density) - std::floor(extent.top * density)};
      };
      auto size = pixelsOf(scale);
      if (size.first * size.second > kMaxPixels) {
        scale *= std::sqrt(kMaxPixels / (size.first * size.second));
        size = pixelsOf(scale);
      }
      const auto [w, h] = size;
      width = static_cast<uint32_t>(std::max(1.0, w));
      height = static_cast<uint32_t>(std::max(1.0, h));
      left = std::floor(extent.left * scale) / scale;
      top = std::floor(extent.top * scale) / scale;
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

    /** Fills `shape` with `color`, blurred with a Gaussian of standard deviation `blurRadius / 2`. */
    void shadow(ID2D1Geometry& shape, double color, double blurRadius) {
      winrt::com_ptr<ID2D1SolidColorBrush> brush;
      check(context->CreateSolidColorBrush(colorOf(color), brush.put()), "creating a brush");
      if (blurRadius <= 0) {
        context->FillGeometry(&shape, brush.get());
        return;
      }
      // Recorded in the box's points, and placed once when the blurred result is drawn.
      winrt::com_ptr<ID2D1CommandList> recorded;
      check(context->CreateCommandList(recorded.put()), "recording a shape");
      context->SetTarget(recorded.get());
      context->SetTransform(D2D1::Matrix3x2F::Identity());
      context->FillGeometry(&shape, brush.get());
      check(recorded->Close(), "recording a shape");
      context->SetTarget(target.get());
      context->SetTransform(placement);
      winrt::com_ptr<ID2D1Effect> blur;
      check(context->CreateEffect(CLSID_D2D1GaussianBlur, blur.put()), "creating a blur");
      blur->SetInput(0, recorded.get());
      check(blur->SetValue(D2D1_GAUSSIANBLUR_PROP_STANDARD_DEVIATION, static_cast<float>(blurRadius / 2)), "setting the blur");
      check(blur->SetValue(D2D1_GAUSSIANBLUR_PROP_BORDER_MODE, D2D1_BORDER_MODE_SOFT), "setting the blur");
      check(blur->SetValue(D2D1_GAUSSIANBLUR_PROP_OPTIMIZATION, D2D1_GAUSSIANBLUR_OPTIMIZATION_QUALITY), "setting the blur");
      context->DrawImage(blur.get());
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

    Drawn finish() {
      check(context->EndDraw(), "drawing");
      context->SetTarget(nullptr);
      auto pixels = std::make_shared<images::Pixels>();
      pixels->width = width;
      pixels->height = height;
      pixels->data.resize(static_cast<size_t>(width) * height * 4);
      check(bitmap->CopyPixels(nullptr, width * 4, static_cast<UINT>(pixels->data.size()), pixels->data.data()), "reading the pixels");
      return Drawn{pixels, left, top, width / scale, height / scale};
    }
  };

} // namespace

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

std::optional<Drawn> drawOutset(const std::vector<BoxShadowOptions>& shadows, const Box& box) {
  struct Shape {
    winrt::com_ptr<ID2D1Geometry> geometry;
    const BoxShadowOptions* options;
  };
  const Rect bounds{0, 0, box.width, box.height};
  std::vector<Shape> shapes;
  std::optional<Rect> extent;
  for (const auto& options : shadows) {
    if (options.inset) {
      continue;
    }
    const double spread = options.spreadDistance;
    const Rect silhouette = bounds.inset(-spread).offset(options.offsetX, options.offsetY);
    auto geometry = roundedRect(silhouette, spreadRadius(box.radius, spread), box.rounded);
    // A fully transparent shadow draws nothing.
    if (geometry == nullptr || (static_cast<uint64_t>(options.color) & 0xff) == 0) {
      continue;
    }
    const Rect reached = silhouette.inset(-reach(options.blurRadius));
    extent = extent.has_value() ? extent->united(reached) : reached;
    shapes.push_back({geometry, &options});
  }
  if (shapes.empty()) {
    return std::nullopt;
  }
  Canvas canvas(*extent, box.scale);
  // The box itself stays clear: an opaque background would cover the shadow there, and a translucent one shows what
  // is behind the view, as on iOS.
  canvas.masked(without(*extent, roundedRect(bounds, box.radius, box.rounded)), [&] {
    // The first shadow is frontmost.
    for (auto shape = shapes.rbegin(); shape != shapes.rend(); ++shape) {
      canvas.shadow(*shape->geometry, shape->options->color, shape->options->blurRadius);
    }
  });
  return canvas.finish();
}

std::optional<Drawn> drawInset(const std::vector<BoxShadowOptions>& shadows, const Box& box) {
  const Rect bounds{0, 0, box.width, box.height};
  const Rect edge = bounds.inset(box.borderWidth);
  if (edge.empty() || std::none_of(shadows.begin(), shadows.end(), [](const BoxShadowOptions& options) { return options.inset; })) {
    return std::nullopt;
  }
  const double edgeRadius = std::max(box.radius - box.borderWidth, 0.0);
  Canvas canvas(bounds, box.scale);
  canvas.masked(roundedRect(edge, edgeRadius, box.rounded), [&] {
    for (auto options = shadows.rbegin(); options != shadows.rend(); ++options) {
      if (!options->inset) {
        continue;
      }
      // The shadow is cast by everything around the edge shrunk by the spread and moved by the offset.
      const double spread = -options->spreadDistance;
      const Rect silhouette = edge.inset(-spread).offset(options->offsetX, options->offsetY);
      const Rect exterior = edge.inset(-reach(options->blurRadius));
      const auto caster = without(exterior, roundedRect(silhouette, spreadRadius(edgeRadius, spread), box.rounded));
      canvas.shadow(*caster, options->color, options->blurRadius);
    }
  });
  return canvas.finish();
}

} // namespace margelo::nitro::renderer::shadows
