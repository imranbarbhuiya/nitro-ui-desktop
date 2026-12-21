#include "BoxShadow.hpp"
#include "Gestures.hpp"
#include "NativeElement.hpp"
#include <NitroModules/GlobalErrorHandler.hpp>
#include <NitroUIRenderer/HybridContainerView.hpp>
#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cstring>

namespace margelo::nitro::renderer {

namespace media = mux::Media;
using Panel = winrt::NitroWin::implementation::NitroPanel;

namespace {

  std::atomic<size_t> liveContents{0};
  std::atomic<size_t> reportedErrors{0};

  /**
   A drawn shadow bitmap, shown nine-sliced: a canvas of up to nine images, a corner, an edge or the middle of the
   bitmap each, copied straight from it. The corners keep their pixels; the edges between them and the middle stretch
   along the sides they run along, whose pixels are all the same there (shadows::Plan). A change of size moves and
   stretches the pieces and draws nothing. The pieces sit on whole pixels, so they meet without a seam.
   */
  struct Sliced {
    mux::Controls::Canvas holder{nullptr};
    std::array<mux::Controls::Image, 9> pieces{nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr};
    bool shown = false;
    /** Where the bitmap's top left corner is from the box's, in points, and its pixels per point. */
    double left = 0;
    double top = 0;
    double scale = 1;
    /** The pixel widths of its three columns and heights of its three rows: the margins and the stretched middle. */
    std::array<uint32_t, 3> columns{};
    std::array<uint32_t, 3> rows{};

    Sliced() {
      holder = mux::Controls::Canvas();
      holder.IsHitTestVisible(false);
      mux::Automation::AutomationProperties::SetAccessibilityView(holder, mux::Automation::Peers::AccessibilityView::Raw);
      for (auto& piece : pieces) {
        piece = mux::Controls::Image();
        piece.Stretch(media::Stretch::Fill);
        piece.IsHitTestVisible(false);
        piece.Visibility(mux::Visibility::Collapsed);
        holder.Children().Append(piece);
      }
      holder.Visibility(mux::Visibility::Collapsed);
    }

    /** Shows `drawn`, or nothing. The drawn bitmap is let go once its pixels are copied. */
    void show(std::optional<shadows::Drawn> drawn) {
      if (!drawn.has_value()) {
        shown = false;
        holder.Visibility(mux::Visibility::Collapsed);
        for (auto& piece : pieces) {
          piece.Source(nullptr);
        }
        return;
      }
      left = drawn->left;
      top = drawn->top;
      scale = drawn->scale;
      columns = {drawn->gridLeft, drawn->pixelWidth - drawn->gridLeft - drawn->gridRight, drawn->gridRight};
      rows = {drawn->gridTop, drawn->pixelHeight - drawn->gridTop - drawn->gridBottom, drawn->gridBottom};
      uint32_t y = 0;
      for (size_t row = 0; row < 3; ++row) {
        uint32_t x = 0;
        for (size_t column = 0; column < 3; ++column) {
          auto& piece = pieces[row * 3 + column];
          const uint32_t width = columns[column];
          const uint32_t height = rows[row];
          if (width == 0 || height == 0) {
            piece.Source(nullptr);
            piece.Visibility(mux::Visibility::Collapsed);
          } else {
            media::Imaging::WriteableBitmap bitmap(static_cast<int32_t>(width), static_cast<int32_t>(height));
            auto buffer = bitmap.PixelBuffer();
            const WICRect rect{static_cast<INT>(x), static_cast<INT>(y), static_cast<INT>(width), static_cast<INT>(height)};
            winrt::check_hresult(drawn->bitmap->CopyPixels(&rect, width * 4, std::min<UINT>(buffer.Length(), width * 4 * height), buffer.data()));
            bitmap.Invalidate();
            piece.Source(bitmap);
            piece.Visibility(mux::Visibility::Visible);
          }
          x += width;
        }
        y += rows[row];
      }
      drawn->bitmap = nullptr;
      shown = true;
      holder.Visibility(mux::Visibility::Visible);
    }

    /**
     Lays the pieces out for a box `dw` by `dh` points larger than the plan's, and returns the rect to arrange the
     holder in, in points from the box's top left corner.
     */
    winrt::Windows::Foundation::Rect place(double dw, double dh) {
      if (!shown) {
        return {};
      }
      const auto middle = [&](uint32_t pixels, double grow) { return static_cast<uint32_t>(std::max(0.0, std::round(pixels + grow * scale))); };
      const std::array<uint32_t, 3> widths{columns[0], middle(columns[1], dw), columns[2]};
      const std::array<uint32_t, 3> heights{rows[0], middle(rows[1], dh), rows[2]};
      uint32_t y = 0;
      for (size_t row = 0; row < 3; ++row) {
        uint32_t x = 0;
        for (size_t column = 0; column < 3; ++column) {
          auto& piece = pieces[row * 3 + column];
          mux::Controls::Canvas::SetLeft(piece, x / scale);
          mux::Controls::Canvas::SetTop(piece, y / scale);
          piece.Width(widths[column] / scale);
          piece.Height(heights[row] / scale);
          x += widths[column];
        }
        y += heights[row];
      }
      const double width = (widths[0] + widths[1] + widths[2]) / scale;
      const double height = (heights[0] + heights[1] + heights[2]) / scale;
      return {static_cast<float>(left), static_cast<float>(top), static_cast<float>(width), static_cast<float>(height)};
    }
  };

  /**
   The XAML of a container's box shadows: the panel its content moved into, and the two bitmaps the shadows are drawn
   in, the outset one under the content panel and the inset one at the bottom of it, over the fill and under the
   children. Released with the view's other XAML, on the UI thread.
   */
  struct ShadowContent {
    winrt::NitroWin::NitroPanel content{nullptr};
    Sliced outset;
    Sliced inset;
    /** The plan the bitmaps were last drawn for (none: nothing to draw, a view with no size), once drawn. */
    bool drawn = false;
    std::optional<shadows::Plan> drawnFor;
    /** Set while a draw waits for the next frame: at most one draw a frame, however often the size changes. */
    media::CompositionTarget::Rendering_revoker nextFrame;

    ShadowContent() {
      ++liveContents;
    }
    ~ShadowContent() {
      nextFrame.revoke();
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
  shadowsChanged();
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
  auto* state = shadowContent(native());
  if (state == nullptr) {
    return;
  }
  // The same bitmaps fit the new size (a nine-sliced one stretches): arrange them now, in this layout pass.
  if (state->drawn && !_shadowsDirty && state->drawnFor == shadowPlan()) {
    placeShadows();
    return;
  }
  // Drawn before the next frame, once, however many changes come before it.
  if (!state->nextFrame) {
    std::weak_ptr<WinView> weak = sharedView();
    state->nextFrame = media::CompositionTarget::Rendering(winrt::auto_revoke, [weak](auto&&, auto&&) {
      if (const auto view = weak.lock(); view != nullptr) {
        static_cast<HybridContainerView*>(view.get())->drawShadows();
      }
    });
  }
}

void HybridContainerView::drawShadows() {
  auto* state = shadowContent(native());
  if (state == nullptr) {
    return;
  }
  state->nextFrame.revoke();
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
  try {
    // One bitmap at a time: each is copied into its image and let go before the next is drawn.
    auto outset = plan.has_value() ? shadows::drawOutset(*plan) : std::nullopt;
    failed = outset.has_value() ? outset->error : nullptr;
    state->outset.show(std::move(outset));
    auto inset = plan.has_value() ? shadows::drawInset(*plan) : std::nullopt;
    if (failed == nullptr && inset.has_value()) {
      failed = inset->error;
    }
    state->inset.show(std::move(inset));
  } catch (...) {
    // Not drawn at all (out of memory, say): the view is left without its shadows until what they depend on changes.
    failed = std::current_exception();
    state->drawn = false;
    state->drawnFor.reset();
    state->outset.show(std::nullopt);
    state->inset.show(std::nullopt);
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
  const auto outset = state->outset.place(dw, dh);
  const auto inset = state->inset.place(dw, dh);
  auto& outsetLayer = winrt::get_self<Panel>(native().panel)->layers.front();
  auto& insetLayer = winrt::get_self<Panel>(state->content)->layers.front();
  if (outsetLayer.rect != outset) {
    outsetLayer.rect = outset;
    native().panel.InvalidateMeasure();
  }
  if (insetLayer.rect != inset) {
    insetLayer.rect = inset;
    state->content.InvalidateMeasure();
  }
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
