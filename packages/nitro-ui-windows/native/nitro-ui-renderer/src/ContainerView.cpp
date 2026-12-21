#include "BoxShadow.hpp"
#include "NativeElement.hpp"
#include <NitroModules/GlobalErrorHandler.hpp>
#include <NitroUIRenderer/HybridContainerView.hpp>
#include <algorithm>
#include <atomic>
#include <cstring>

namespace margelo::nitro::renderer {

namespace media = mux::Media;
using Panel = winrt::NitroWin::implementation::NitroPanel;

namespace {

  std::atomic<size_t> liveContents{0};

  /**
   The XAML of a container's box shadows: the panel its content moved into, and the two images the shadows are drawn
   in, the outset one under the content panel and the inset one at the bottom of it, over the fill and under the
   children. Released with the view's other XAML, on the UI thread.
   */
  struct ShadowContent {
    winrt::NitroWin::NitroPanel content{nullptr};
    mux::Controls::Image outset{nullptr};
    mux::Controls::Image inset{nullptr};
    /** The box the images were last drawn for. */
    std::optional<shadows::Box> drawnFor;

    ShadowContent() {
      ++liveContents;
    }
    ~ShadowContent() {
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

  /** An image that shows a drawn bitmap pixel for pixel, never takes input and is not UI Automation content. */
  mux::Controls::Image shadowImage() {
    mux::Controls::Image image;
    image.Stretch(media::Stretch::Fill);
    image.IsHitTestVisible(false);
    mux::Automation::AutomationProperties::SetAccessibilityView(image, mux::Automation::Peers::AccessibilityView::Raw);
    return image;
  }

  void show(const mux::Controls::Image& image, const std::optional<shadows::Drawn>& drawn) {
    if (!drawn.has_value()) {
      image.Source(nullptr);
      image.Visibility(mux::Visibility::Collapsed);
      return;
    }
    media::Imaging::WriteableBitmap bitmap(static_cast<int32_t>(drawn->pixels->width), static_cast<int32_t>(drawn->pixels->height));
    auto buffer = bitmap.PixelBuffer();
    std::memcpy(buffer.data(), drawn->pixels->data.data(), std::min<size_t>(buffer.Length(), drawn->pixels->data.size()));
    bitmap.Invalidate();
    image.Source(bitmap);
    image.Visibility(mux::Visibility::Visible);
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
}

void HybridContainerView::setBoxShadows(const std::vector<BoxShadowOptions>& shadows, const std::optional<bool>&) {
  for (const auto& shadow : shadows) {
    shadows::validate(shadow);
  }
  if (shadows == _shadows) {
    return;
  }
  _shadows = shadows;
  if (!_shadows.empty()) {
    installShadowContent();
  }
  drawShadows(true);
}

void HybridContainerView::setCornerRadius(double cornerRadius) {
  WinView::setCornerRadius(cornerRadius);
  drawShadows(false);
}

void HybridContainerView::setMaskedCorners(const std::vector<Corner>& maskedCorners) {
  WinView::setMaskedCorners(maskedCorners);
  drawShadows(false);
}

void HybridContainerView::setBorderWidth(const std::optional<double>& borderWidth) {
  WinView::setBorderWidth(borderWidth);
  drawShadows(false);
}

void HybridContainerView::frameChanged() {
  // A move alone changes nothing the shadows depend on: drawShadows compares the box.
  drawShadows(false);
}

void HybridContainerView::scaleChanged() {
  drawShadows(false);
}

bool HybridContainerView::hasShadowContent() const {
  return _native->shadows != nullptr;
}

size_t HybridContainerView::liveShadowContents() {
  return liveContents.load();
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
  outer.Children().Clear();
  state->inset = shadowImage();
  content.Children().Append(state->inset);
  for (const auto& child : children) {
    content.Children().Append(child);
  }
  state->outset = shadowImage();
  outer.Children().Append(state->outset);
  outer.Children().Append(content);
  winrt::get_self<Panel>(outer)->layers = {{state->outset, false, {}}, {content, true, {}}};
  contentPanel->layers = {{state->inset, true, {}}};
  state->content = content;

  native.surface = content;
  native.clipped = content;
  native.shadows = state;
  outer.InvalidateMeasure();
  if (focusInside && focused != nullptr) {
    focused.Focus(focusState == mux::FocusState::Unfocused ? mux::FocusState::Programmatic : focusState);
  }
}

void HybridContainerView::drawShadows(bool force) {
  auto* state = shadowContent(native());
  if (state == nullptr) {
    return;
  }
  const auto masked = getMaskedCorners();
  const auto rounds = [&](Corner corner) { return masked.empty() || std::find(masked.begin(), masked.end(), corner) != masked.end(); };
  const double border = getBorderWidth().value_or(0);
  const double radius = effectiveCornerRadius();
  shadows::Box box;
  box.width = frame().width;
  box.height = frame().height;
  // WinUI draws a border's outer edge half its width beyond the corner radius (WinView::effectiveCornerRadius).
  box.radius = radius > 0 && border > 0 ? radius + border / 2 : radius;
  box.rounded = {rounds(Corner::TOPLEFT), rounds(Corner::TOPRIGHT), rounds(Corner::BOTTOMRIGHT), rounds(Corner::BOTTOMLEFT)};
  box.borderWidth = border;
  box.scale = WinContext::scale();
  if (!force && state->drawnFor == box) {
    return;
  }
  state->drawnFor = box;
  ++_shadowDraws;
  try {
    const auto outset = shadows::drawOutset(_shadows, box);
    show(state->outset, outset);
    auto& layer = winrt::get_self<Panel>(native().panel)->layers.front();
    layer.rect = outset.has_value() ? winrt::Windows::Foundation::Rect{static_cast<float>(outset->left), static_cast<float>(outset->top),
                                                                       static_cast<float>(outset->width), static_cast<float>(outset->height)}
                                    : winrt::Windows::Foundation::Rect{};
    show(state->inset, shadows::drawInset(_shadows, box));
    native().panel.InvalidateMeasure();
  } catch (...) {
    // Called from layout and scale changes as well as from JS: report it, and leave the view without its shadows.
    state->drawnFor.reset();
    show(state->outset, std::nullopt);
    show(state->inset, std::nullopt);
    GlobalErrorHandler::reportError(ErrorSource::UICallback, std::current_exception());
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
