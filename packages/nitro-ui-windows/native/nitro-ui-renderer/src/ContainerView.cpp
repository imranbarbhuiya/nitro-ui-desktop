#include "BoxShadow.hpp"
#include "Gestures.hpp"
#include "NativeElement.hpp"
#include <NitroModules/GlobalErrorHandler.hpp>
#include <NitroUIRenderer/HybridContainerView.hpp>
#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstring>
#include <memory>
#include <optional>
#include <stdexcept>
#include <utility>
#include <vector>

namespace margelo::nitro::renderer {

namespace media = mux::Media;
using Panel = winrt::NitroWin::implementation::NitroPanel;

namespace {

  std::atomic<size_t> liveContents{0};
  std::atomic<size_t> reportedErrors{0};
  size_t bitmapsDrawn = 0;
  /** Set by the self-test: drawing a shadow throws, as running out of memory would. UI thread. */
  bool failDraws = false;
  size_t bitmapsShared = 0;

  /**
   A drawn bitmap cut into the images that show it: one per run of its columns and of its rows (shadows::Segment), each
   holding that run's pixels as they were drawn. Shared by every view whose shadows have an equal plan.
   */
  struct Pieces {
    std::vector<media::Imaging::WriteableBitmap> sources;
    std::vector<shadows::Segment> columns;
    std::vector<shadows::Segment> rows;
    double left = 0;
    double top = 0;
    double scale = 1;
    /** The display's scale: lower than `scale` for a bitmap drawn at a lower density to stay under the caps. */
    double screen = 1;
    uint32_t pixelWidth = 0;
    uint32_t pixelHeight = 0;
  };

  /** Copies `drawn` into its pieces and lets the drawn bitmap go: from then on only the pieces hold its pixels. */
  std::shared_ptr<const Pieces> cut(shadows::Drawn drawn, double screen) {
    auto pieces = std::make_shared<Pieces>();
    pieces->screen = screen;
    pieces->columns = std::move(drawn.columns);
    pieces->rows = std::move(drawn.rows);
    pieces->left = drawn.left;
    pieces->top = drawn.top;
    pieces->scale = drawn.scale;
    pieces->pixelWidth = drawn.pixelWidth;
    pieces->pixelHeight = drawn.pixelHeight;
    // Read straight from the bitmap's memory, one piece's rows at a time.
    winrt::com_ptr<IWICBitmapLock> lock;
    const WICRect all{0, 0, static_cast<INT>(drawn.pixelWidth), static_cast<INT>(drawn.pixelHeight)};
    winrt::check_hresult(drawn.bitmap->Lock(&all, WICBitmapLockRead, lock.put()));
    UINT stride = 0;
    UINT size = 0;
    BYTE* pixels = nullptr;
    winrt::check_hresult(lock->GetStride(&stride));
    winrt::check_hresult(lock->GetDataPointer(&size, &pixels));
    uint32_t y = 0;
    for (const auto& row : pieces->rows) {
      uint32_t x = 0;
      for (const auto& column : pieces->columns) {
        media::Imaging::WriteableBitmap bitmap(static_cast<int32_t>(column.pixels), static_cast<int32_t>(row.pixels));
        auto buffer = bitmap.PixelBuffer();
        auto* out = buffer.data();
        const size_t rowBytes = static_cast<size_t>(column.pixels) * 4;
        for (uint32_t line = 0; line < row.pixels && (line + 1) * rowBytes <= buffer.Length(); ++line) {
          std::memcpy(out + line * rowBytes, pixels + static_cast<size_t>(y + line) * stride + static_cast<size_t>(x) * 4, rowBytes);
        }
        bitmap.Invalidate();
        pieces->sources.push_back(bitmap);
        x += column.pixels;
      }
      y += row.pixels;
    }
    lock = nullptr;
    drawn.bitmap = nullptr;
    return pieces;
  }

  /** Bitmaps cut for a plan, outset or inset, while a view shows them. UI thread. */
  struct Shared {
    shadows::Plan plan;
    bool inset = false;
    std::weak_ptr<const Pieces> pieces;
  };
  std::vector<Shared>& sharedPieces() {
    static std::vector<Shared> entries;
    return entries;
  }
  std::shared_ptr<const Pieces> findShared(const shadows::Plan& plan, bool inset) {
    auto& entries = sharedPieces();
    std::erase_if(entries, [](const Shared& entry) { return entry.pieces.expired(); });
    for (const auto& entry : entries) {
      if (entry.inset == inset && entry.plan == plan) {
        return entry.pieces.lock();
      }
    }
    return nullptr;
  }

  /**
   The most pixels a transformed view's shadow is joined into one image with. Past it (a huge spread, say) the pieces
   stay, and a hairline can show where they meet while the view is transformed.
   */
  constexpr uint64_t kMaxJoinedPixels = 8 * 1024 * 1024;

  /**
   How long a view's transform and size must stay as they are before its shadow goes back to its pieces (transform) or
   is joined again (size): a drag or a spring that passes whole pixels, or a resize, does not join it again each step.
   */
  constexpr auto kSettle = std::chrono::milliseconds(100);

  /**
   A canvas of images showing pieces of a bitmap: the runs of columns and rows it keeps are shown at their pixels, the
   stretched ones stretched along the axis they run along. A change of size moves and stretches the images and draws
   nothing. The images sit on whole pixels, so they meet without a seam; they are made when first needed.
   */
  struct Shown {
    mux::Controls::Canvas holder{nullptr};
    std::vector<mux::Controls::Image> images;
    std::shared_ptr<const Pieces> pieces;
    /**
     The pieces put together into one image, for a view that is scaled, turned or moved by part of a pixel: drawn so,
     the images' edges where they meet would each cover the pixels on the join in part, letting a lighter line through.
     */
    mux::Controls::Image whole{nullptr};
    media::Imaging::WriteableBitmap wholeBitmap{nullptr};
    /** The size `wholeBitmap` was joined for, and one it could not be joined for (out of memory). */
    std::optional<std::pair<double, double>> wholeFor;
    std::optional<std::pair<double, double>> joinFailedFor;
    /** What the images were last laid out for, to skip laying them out again when only the view's position changed. */
    std::optional<std::pair<double, double>> placedFor;
    bool placedJoined = false;
    winrt::Windows::Foundation::Rect placed{};

    Shown() {
      holder = mux::Controls::Canvas();
      holder.IsHitTestVisible(false);
      // The images are placed on whole pixels of the bitmap's density, from the view's origin: layout rounding would
      // move them by what it rounds the view's position by, off the view's edges.
      holder.UseLayoutRounding(false);
      mux::Automation::AutomationProperties::SetAccessibilityView(holder, mux::Automation::Peers::AccessibilityView::Raw);
      holder.Visibility(mux::Visibility::Collapsed);
    }

    static mux::Controls::Image makeImage() {
      mux::Controls::Image image;
      image.Stretch(media::Stretch::Fill);
      image.IsHitTestVisible(false);
      image.UseLayoutRounding(false);
      return image;
    }

    void show(std::shared_ptr<const Pieces> shown) {
      if (shown == pieces && shown != nullptr) {
        return;
      }
      pieces = std::move(shown);
      placedFor.reset();
      joinFailedFor.reset();
      dropWhole();
      const size_t count = pieces == nullptr ? 0 : pieces->sources.size();
      while (images.size() < count) {
        auto image = makeImage();
        holder.Children().Append(image);
        images.push_back(image);
      }
      for (size_t index = 0; index < images.size(); ++index) {
        auto& image = images[index];
        if (index < count) {
          image.Source(pieces->sources[index]);
          image.Visibility(mux::Visibility::Visible);
        } else {
          image.Source(nullptr);
          image.Visibility(mux::Visibility::Collapsed);
        }
      }
      holder.Visibility(count > 0 ? mux::Visibility::Visible : mux::Visibility::Collapsed);
    }

    void dropWhole() {
      if (wholeBitmap == nullptr) {
        return;
      }
      wholeBitmap = nullptr;
      wholeFor.reset();
      whole.Source(nullptr);
      whole.Visibility(mux::Visibility::Collapsed);
    }

    /** The pieces, stretched to `widths` by `heights` pixels, copied into one bitmap. */
    media::Imaging::WriteableBitmap join(const std::vector<uint32_t>& widths, const std::vector<uint32_t>& heights, uint32_t width, uint32_t height) const {
      media::Imaging::WriteableBitmap bitmap(static_cast<int32_t>(width), static_cast<int32_t>(height));
      auto buffer = bitmap.PixelBuffer();
      auto* out = reinterpret_cast<uint32_t*>(buffer.data());
      const size_t columns = pieces->columns.size();
      std::vector<const uint32_t*> sources;
      for (const auto& source : pieces->sources) {
        sources.push_back(reinterpret_cast<const uint32_t*>(source.PixelBuffer().data()));
      }
      uint32_t y = 0;
      for (size_t row = 0; row < heights.size(); ++row) {
        const uint32_t from = pieces->rows[row].pixels;
        if (from == 0) {
          y += heights[row];
          continue;
        }
        for (uint32_t line = 0; line < heights[row]; ++line, ++y) {
          // A stretch's rows (columns) are all the same: which one is copied does not matter.
          const uint32_t sourceLine = std::min(from - 1, static_cast<uint32_t>(static_cast<uint64_t>(line) * from / heights[row]));
          uint32_t* target = out + static_cast<size_t>(y) * width;
          for (size_t column = 0; column < columns; ++column) {
            const uint32_t pixels = pieces->columns[column].pixels;
            const uint32_t* source = sources[row * columns + column] + static_cast<size_t>(sourceLine) * pixels;
            if (widths[column] == pixels) {
              std::memcpy(target, source, static_cast<size_t>(pixels) * 4);
            } else {
              for (uint32_t x = 0; x < widths[column]; ++x) {
                target[x] = source[std::min(pixels - 1, static_cast<uint32_t>(static_cast<uint64_t>(x) * pixels / widths[column]))];
              }
            }
            target += widths[column];
          }
        }
      }
      bitmap.Invalidate();
      return bitmap;
    }

    /**
     Lays the images out for a box `dw` by `dh` points larger than the plan's, and returns the rect to arrange the holder
     in, in points from the box's top left corner. As one image if `joined`: the one joined for this size, or a new one if
     `rejoin`; otherwise (resizing) as the pieces until it may be joined again.
     */
    winrt::Windows::Foundation::Rect place(double dw, double dh, bool joined, bool rejoin) {
      if (pieces == nullptr) {
        return {};
      }
      const std::pair size{dw, dh};
      const double scale = pieces->scale;
      const auto lengths = [&](const std::vector<shadows::Segment>& segments, double grow) {
        std::vector<uint32_t> result;
        for (const auto& segment : segments) {
          const double extra = segment.stretched ? segment.extra + (segment.middle ? grow : 0) : 0;
          result.push_back(static_cast<uint32_t>(std::max(0.0, std::round(segment.pixels + extra * scale))));
        }
        return result;
      };
      const auto widths = lengths(pieces->columns, dw);
      const auto heights = lengths(pieces->rows, dh);
      // Where the images meet, in points from the holder's origin: on the screen's pixels, which are the bitmap's
      // unless it was drawn at a lower density. Two images meeting inside a screen pixel would each cover it in part.
      const auto edges = [&](const std::vector<uint32_t>& lengths, double origin) {
        std::vector<double> result{0};
        uint32_t at = 0;
        for (const uint32_t length : lengths) {
          at += length;
          const double point = at / scale;
          result.push_back(pieces->screen == scale ? point : std::round((origin + point) * pieces->screen) / pieces->screen - origin);
        }
        return result;
      };
      const auto xs = edges(widths, pieces->left);
      const auto ys = edges(heights, pieces->top);
      uint32_t totalWidth = 0;
      for (const uint32_t width : widths) {
        totalWidth += width;
      }
      uint32_t totalHeight = 0;
      for (const uint32_t height : heights) {
        totalHeight += height;
      }
      const bool current = wholeBitmap != nullptr && wholeFor == size;
      joined = joined && pieces->sources.size() > 1 && totalWidth > 0 && totalHeight > 0 &&
               static_cast<uint64_t>(totalWidth) * totalHeight <= kMaxJoinedPixels && (current || (rejoin && joinFailedFor != size));
      if (placedFor == size && placedJoined == joined) {
        return placed;
      }
      if (joined && !current) {
        try {
          wholeBitmap = join(widths, heights, totalWidth, totalHeight);
          wholeFor = size;
        } catch (...) {
          // Out of memory, say: the pieces show it, with a hairline where they meet, until the size changes.
          joinFailedFor = size;
          joined = false;
        }
      }
      if (joined) {
        if (whole == nullptr) {
          whole = makeImage();
          holder.Children().Append(whole);
        }
        whole.Source(wholeBitmap);
        whole.Visibility(mux::Visibility::Visible);
        mux::Controls::Canvas::SetLeft(whole, 0);
        mux::Controls::Canvas::SetTop(whole, 0);
        whole.Width(xs.back());
        whole.Height(ys.back());
      } else {
        dropWhole();
      }
      size_t index = 0;
      for (size_t row = 0; row < heights.size(); ++row) {
        for (size_t column = 0; column < widths.size(); ++column) {
          auto& image = images[index++];
          image.Visibility(joined ? mux::Visibility::Collapsed : mux::Visibility::Visible);
          mux::Controls::Canvas::SetLeft(image, xs[column]);
          mux::Controls::Canvas::SetTop(image, ys[row]);
          image.Width(std::max(0.0, xs[column + 1] - xs[column]));
          image.Height(std::max(0.0, ys[row + 1] - ys[row]));
        }
      }
      placedFor = size;
      placedJoined = joined;
      placed = {static_cast<float>(pieces->left), static_cast<float>(pieces->top), static_cast<float>(xs.back()), static_cast<float>(ys.back())};
      return placed;
    }
  };

  /**
   The XAML of a container's box shadows: the panel its content moved into, and the two canvases the shadows are shown
   in, the outset one under the content panel and the inset one at the bottom of it, over the fill and under the
   children. Released with the view's other XAML, on the UI thread.
   */
  struct ShadowContent {
    winrt::NitroWin::NitroPanel content{nullptr};
    Shown outset;
    Shown inset;
    /** The plan the bitmaps were last drawn for (none: nothing to draw, a view with no size), once drawn. */
    bool drawn = false;
    std::optional<shadows::Plan> drawnFor;
    /** The outset bitmap's size in pixels when it was last drawn. */
    uint32_t outsetPixels = 0;
    /** Arranges the shadows again once the view's transform or size settled (kSettle). */
    winrt::Microsoft::UI::Dispatching::DispatcherQueueTimer settle{nullptr};

    ShadowContent() {
      ++liveContents;
    }
    ~ShadowContent() {
      if (settle != nullptr) {
        settle.Stop();
      }
      if (content != nullptr) {
        // Like the outer panel at release: a child view that outlives this one can join another parent.
        content.Children().Clear();
      }
      --liveContents;
    }
  };

  ShadowContent* shadowContent(NativeElement& native) {
    return static_cast<ShadowContent*>(native.shadows.get());
  }

  /** Whether `brush` paints every pixel it covers opaquely. */
  bool opaque(const media::Brush& brush) {
    if (brush == nullptr || brush.Opacity() < 1) {
      return false;
    }
    if (const auto solid = brush.try_as<media::SolidColorBrush>()) {
      return solid.Color().A == 255;
    }
    if (const auto gradient = brush.try_as<media::GradientBrush>()) {
      const auto stops = gradient.GradientStops();
      if (stops.Size() == 0) {
        return false;
      }
      for (const auto& stop : stops) {
        if (stop.Color().A != 255) {
          return false;
        }
      }
      return true;
    }
    return false;
  }

} // namespace

HybridContainerView::~HybridContainerView() {
  // An atomic store, as ~WinView does for the outer panel: layout and UIA stop reaching this view right away.
  if (auto* state = shadowContent(native()); state != nullptr) {
    winrt::get_self<Panel>(state->content)->owner = nullptr;
  }
}

void HybridContainerView::setBackgroundGradient(const LinearGradientOptions& gradient) {
  media::LinearGradientBrush brush;
  // CAGradientLayer's defaults: top center to bottom center, stops spread evenly.
  brush.StartPoint(gradient.start.has_value() ? winrt::Windows::Foundation::Point{static_cast<float>(gradient.start->x), static_cast<float>(gradient.start->y)}
                                              : winrt::Windows::Foundation::Point{0.5f, 0.0f});
  brush.EndPoint(gradient.end.has_value() ? winrt::Windows::Foundation::Point{static_cast<float>(gradient.end->x), static_cast<float>(gradient.end->y)}
                                          : winrt::Windows::Foundation::Point{0.5f, 1.0f});
  const auto count = gradient.colors.size();
  for (size_t index = 0; index < count; ++index) {
    media::GradientStop stop;
    stop.Color(toColor(gradient.colors[index]));
    if (gradient.locations.has_value() && index < gradient.locations->size()) {
      stop.Offset((*gradient.locations)[index]);
    } else {
      stop.Offset(count > 1 ? static_cast<double>(index) / static_cast<double>(count - 1) : 0.0);
    }
    brush.GradientStops().Append(stop);
  }
  native().surface.Background(brush);
  shadowsChanged();
}

void HybridContainerView::setBoxShadows(const std::vector<BoxShadowOptions>& shadows, const std::optional<bool>&) {
  for (const auto& shadow : shadows) {
    shadows::validate(shadow);
  }
  if (shadows == _shadows) {
    return;
  }
  _shadows = shadows;
  _shadowsDirty = true;
  _shadowErrorReported = false;
  if (!_shadows.empty()) {
    installShadowContent();
  }
  shadowsChanged();
}

void HybridContainerView::setBackgroundColor(const std::optional<double>& color) {
  WinView::setBackgroundColor(color);
  shadowsChanged();
}

void HybridContainerView::setBorderColor(const std::optional<double>& color) {
  WinView::setBorderColor(color);
  shadowsChanged();
}

void HybridContainerView::setCornerRadius(double cornerRadius) {
  WinView::setCornerRadius(cornerRadius);
  shadowsChanged();
}

void HybridContainerView::setMaskedCorners(const std::vector<Corner>& maskedCorners) {
  WinView::setMaskedCorners(maskedCorners);
  shadowsChanged();
}

void HybridContainerView::setBorderWidth(const std::optional<double>& borderWidth) {
  WinView::setBorderWidth(borderWidth);
  shadowsChanged();
}

void HybridContainerView::themeChanged() {
  WinView::themeChanged();
  shadowsChanged();
}

void HybridContainerView::frameChanged() {
  // A move alone changes nothing the shadows depend on; a new size is arranged anyway.
  if (shadowContent(native()) != nullptr && (frame().width != _shadowSize.first || frame().height != _shadowSize.second)) {
    _shadowSize = {frame().width, frame().height};
    const auto now = std::chrono::steady_clock::now();
    _resizedAgain = now - _lastResized < kSettle;
    _lastResized = now;
    shadowsChanged();
  }
}

void HybridContainerView::scaleChanged() {
  shadowsChanged();
}

bool HybridContainerView::hasShadowContent() const {
  return _native->shadows != nullptr;
}

size_t HybridContainerView::liveShadowContents() {
  return liveContents.load();
}

size_t HybridContainerView::shadowErrorsReported() {
  return reportedErrors.load();
}

void HybridContainerView::installShadowContent() {
  auto& native = this->native();
  if (native.shadows != nullptr) {
    return;
  }
  auto state = std::make_shared<ShadowContent>();
  const auto outer = native.panel;
  auto content = winrt::make<Panel>();
  auto* contentPanel = winrt::get_self<Panel>(content);
  contentPanel->owner = this;
  contentPanel->content = true;
  // The outer panel is the view in UI Automation: this one is skipped, and its children are the view's children there.
  mux::Automation::AutomationProperties::SetAccessibilityView(content, mux::Automation::Peers::AccessibilityView::Raw);

  // The fill, the border, the corners and the clip move to the content panel.
  content.Background(outer.Background());
  outer.Background(nullptr);
  content.BorderBrush(outer.BorderBrush());
  outer.BorderBrush(nullptr);
  content.BorderThickness(outer.BorderThickness());
  outer.BorderThickness(mux::ThicknessHelper::FromUniformLength(0));
  content.CornerRadius(outer.CornerRadius());
  outer.CornerRadius(mux::CornerRadiusHelper::FromUniformRadius(0));
  content.Clip(outer.Clip());
  outer.Clip(nullptr);

  // So do the children, which only a shadow set after they were added has to move: React sets the props of a view
  // before it adds its children. A focused descendant gets its focus back.
  const auto root = outer.XamlRoot();
  const auto focused = root == nullptr ? nullptr : mux::Input::FocusManager::GetFocusedElement(root).try_as<mux::Controls::Control>();
  bool focusInside = false;
  for (mux::DependencyObject node = focused; node != nullptr; node = media::VisualTreeHelper::GetParent(node)) {
    if (node == outer) {
      focusInside = true;
      break;
    }
  }
  const auto focusState = focusInside ? focused.FocusState() : mux::FocusState::Unfocused;
  std::vector<mux::UIElement> children;
  for (const auto& child : outer.Children()) {
    children.push_back(child);
  }
  {
    // Taking the children out of the tree ends a pointer capture inside them, as a removal does (WinView::removeChild):
    // that is not the end of a press on them. Once they are back, detached() has the view that captured the press
    // capture it again.
    const GestureTracker::Removal removal;
    outer.Children().Clear();
    content.Children().Append(state->inset.holder);
    for (const auto& child : children) {
      content.Children().Append(child);
    }
    outer.Children().Append(state->outset.holder);
    outer.Children().Append(content);
  }
  winrt::get_self<Panel>(outer)->layers = {{state->outset.holder, false, {}}, {content, true, {}}};
  contentPanel->layers = {{state->inset.holder, false, {}}};
  state->content = content;

  native.surface = content;
  native.clipped = content;
  native.shadows = state;
  outer.InvalidateMeasure();
  if (focusInside && focused != nullptr) {
    focused.Focus(focusState == mux::FocusState::Unfocused ? mux::FocusState::Programmatic : focusState);
  }
  for (const auto& child : this->children()) {
    GestureTracker::detached(*child);
  }
}

std::optional<shadows::Plan> HybridContainerView::shadowPlan() {
  const auto masked = getMaskedCorners();
  const auto rounds = [&](Corner corner) { return masked.empty() || std::find(masked.begin(), masked.end(), corner) != masked.end(); };
  const double border = getBorderWidth().value_or(0);
  const double radius = getCornerRadius();
  shadows::Box box;
  box.width = frame().width;
  box.height = frame().height;
  // WinUI draws a border's outer edge half its width beyond the corner radius (WinView::effectiveCornerRadius). The
  // radius is not capped here: as on iOS, each shape caps its own, after the spread.
  box.radius = radius > 0 && border > 0 ? radius + border / 2 : radius;
  box.rounded = {rounds(Corner::TOPLEFT), rounds(Corner::TOPRIGHT), rounds(Corner::BOTTOMRIGHT), rounds(Corner::BOTTOMLEFT)};
  box.borderWidth = border;
  box.scale = WinContext::scale();
  const auto surface = native().surface;
  box.opaqueFill = surface != nullptr && opaque(surface.Background()) && (border <= 0 || opaque(surface.BorderBrush()));
  return shadows::plan(_shadows, box);
}

void HybridContainerView::shadowsChanged() {
  // Drawn, or arranged for the new size, in the next arrange pass: once, however many changes come before it, and after
  // the layout pass that may change the frame again (LayoutRequests run in measure).
  if (shadowContent(native()) != nullptr) {
    native().panel.InvalidateArrange();
  }
}

void HybridContainerView::arranging() {
  if (shadowContent(native()) != nullptr) {
    drawShadows();
  }
}

void HybridContainerView::transformChanged() {
  // Transformed, the shadow shows as one image; back on the pixel grid, as its pieces again.
  shadowsChanged();
}

void HybridContainerView::drawShadows() {
  auto* state = shadowContent(native());
  if (state == nullptr) {
    return;
  }
  const auto plan = shadowPlan();
  if (state->drawn && !_shadowsDirty && state->drawnFor == plan) {
    placeShadows();
    return;
  }
  state->drawn = true;
  state->drawnFor = plan;
  _shadowsDirty = false;
  ++_shadowDraws;
  const auto started = std::chrono::steady_clock::now();
  std::exception_ptr failed;
  // Shared with the views whose plan is the same, or drawn, cut into pieces and let go before the next is drawn.
  const auto piecesFor = [&](bool inset) -> std::shared_ptr<const Pieces> {
    if (!plan.has_value()) {
      return nullptr;
    }
    if (failDraws) {
      throw std::runtime_error("Drawing a box shadow failed (the self-test's forced failure).");
    }
    if (auto shared = findShared(*plan, inset); shared != nullptr) {
      ++bitmapsShared;
      return shared;
    }
    auto drawn = inset ? shadows::drawInset(*plan) : shadows::drawOutset(*plan);
    if (!drawn.has_value()) {
      return nullptr;
    }
    ++bitmapsDrawn;
    if (!inset) {
      state->outsetPixels = drawn->pixelWidth * drawn->pixelHeight;
    }
    const auto error = drawn->error;
    if (failed == nullptr) {
      failed = error;
    }
    auto pieces = cut(std::move(*drawn), plan->scale);
    if (error == nullptr) {
      sharedPieces().push_back({*plan, inset, pieces});
    }
    return pieces;
  };
  try {
    state->outset.show(piecesFor(false));
    state->inset.show(piecesFor(true));
  } catch (...) {
    // Not drawn at all (out of memory, say): the view is left without its shadows until what they depend on changes.
    // The plan stays drawn: drawing again in each arrange pass would fail again, and could keep layout from settling.
    failed = std::current_exception();
    state->outset.show(nullptr);
    state->inset.show(nullptr);
  }
  placeShadows();
  const double ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - started).count();
  _shadowDrawMs += ms;
  _longestShadowDrawMs = std::max(_longestShadowDrawMs, ms);
  // Reported once for a list of shadows, not again on each later change of the size.
  if (failed != nullptr && !_shadowErrorReported) {
    _shadowErrorReported = true;
    ++reportedErrors;
    GlobalErrorHandler::reportError(ErrorSource::UICallback, failed);
  }
}

void HybridContainerView::placeShadows() {
  auto* state = shadowContent(native());
  if (state == nullptr) {
    return;
  }
  const double dw = state->drawnFor.has_value() ? frame().width - state->drawnFor->width : 0;
  const double dh = state->drawnFor.has_value() ? frame().height - state->drawnFor->height : 0;
  // Transformed, or until it has not been for kSettle, the shadow shows as one image; while the size keeps changing (a
  // second change within kSettle of the one before), as its pieces, joined again once the size settled. A single new
  // size is joined at once.
  using Clock = std::chrono::steady_clock;
  const auto now = Clock::now();
  const bool transformed = isTransformed();
  if (transformed) {
    _lastTransformed = now;
  }
  const bool joined = transformed || now - _lastTransformed < kSettle;
  const bool resizing = _resizedAgain && now - _lastResized < kSettle;
  const auto outset = state->outset.place(dw, dh, joined, !resizing);
  const auto inset = state->inset.place(dw, dh, joined, !resizing);
  std::optional<Clock::time_point> revisit;
  if (joined && !transformed) {
    revisit = _lastTransformed + kSettle;
  }
  if (joined && resizing) {
    revisit = std::max(revisit.value_or(now), _lastResized + kSettle);
  }
  if (revisit.has_value()) {
    if (state->settle == nullptr) {
      state->settle = winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().CreateTimer();
      state->settle.IsRepeating(false);
      std::weak_ptr<WinView> weak = sharedView();
      state->settle.Tick([weak](auto&&, auto&&) {
        if (const auto view = std::dynamic_pointer_cast<HybridContainerView>(weak.lock())) {
          view->shadowsChanged();
        }
      });
    }
    state->settle.Stop();
    const auto wait = std::max<Clock::duration>(std::chrono::milliseconds(1), *revisit - now + std::chrono::milliseconds(1));
    state->settle.Interval(std::chrono::duration_cast<winrt::Windows::Foundation::TimeSpan>(wait));
    state->settle.Start();
  }
  // Called as the outer panel arranges: it arranges its layers next, the content panel among them.
  winrt::get_self<Panel>(native().panel)->layers.front().rect = outset;
  if (auto& insetLayer = winrt::get_self<Panel>(state->content)->layers.front(); insetLayer.rect != inset) {
    insetLayer.rect = inset;
    state->content.InvalidateArrange();
  }
}

uint32_t HybridContainerView::outsetShadowPixels() const {
  auto* state = static_cast<ShadowContent*>(_native->shadows.get());
  return state == nullptr ? 0 : state->outsetPixels;
}

void HybridContainerView::failShadowDrawsForTesting(bool fail) {
  failDraws = fail;
}

bool HybridContainerView::shadowShownJoined() const {
  auto* state = static_cast<ShadowContent*>(_native->shadows.get());
  return state != nullptr && state->outset.wholeBitmap != nullptr;
}

size_t HybridContainerView::shadowBitmapsDrawn() {
  return bitmapsDrawn;
}

size_t HybridContainerView::shadowBitmapsShared() {
  return bitmapsShared;
}

std::pair<uint32_t, uint32_t> HybridContainerView::shadowCanvasPixels(double width, double height, double scale, bool blurred) {
  const auto size = shadows::canvasSize(width, height, scale, blurred);
  return {size.width, size.height};
}

void HybridContainerView::insertChildElement(uint32_t index, WinView& child) {
  if (auto* state = shadowContent(native()); state != nullptr) {
    // After the inset shadow image.
    state->content.Children().InsertAt(index + 1, child.native().element);
    return;
  }
  WinView::insertChildElement(index, child);
}

void HybridContainerView::removeChildElement(uint32_t index, WinView& child) {
  if (auto* state = shadowContent(native()); state != nullptr) {
    state->content.Children().RemoveAt(index + 1);
    return;
  }
  WinView::removeChildElement(index, child);
}

void HybridContainerView::childLayoutChanged() {
  WinView::childLayoutChanged();
  if (auto* state = shadowContent(native()); state != nullptr) {
    state->content.InvalidateMeasure();
  }
}

} // namespace margelo::nitro::renderer
