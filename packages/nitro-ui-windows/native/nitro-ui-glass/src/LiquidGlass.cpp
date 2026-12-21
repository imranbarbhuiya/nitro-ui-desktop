#include "NativeElement.hpp"
#include <NitroGlass/HybridNativeLiquidGlassView.hpp>
#include <NitroUIRenderer/HybridAnimator.hpp>
#include <algorithm>
#include <array>
#include <cmath>

namespace margelo::nitro::glass {

namespace mux = winrt::Microsoft::UI::Xaml;
namespace controls = mux::Controls;
namespace media = mux::Media;
using renderer::WinContext;

namespace {

/** How far an interactive view's material grows while pressed, and how long it takes. */
constexpr float kPressedScale = 1.04f;
constexpr double kPressSeconds = 0.15;
/** UIKit's default glass animation, as on macOS. */
constexpr double kDefaultSeconds = 0.25;

/** One look of the material: the values of WinUI's in-app acrylic resources (AcrylicInAppFillColorDefault). */
struct Look {
  winrt::Windows::UI::Color tint;
  double tintOpacity;
  double luminosity;
  winrt::Windows::UI::Color fallback;
};

constexpr winrt::Windows::UI::Color rgb(uint8_t r, uint8_t g, uint8_t b) {
  return {255, r, g, b};
}

Look lookFor(LiquidGlassEffect effect, bool dark) {
  if (effect == LiquidGlassEffect::CLEAR) {
    // Thinner: less of the luminosity layer, so more of what is behind shows through.
    return dark ? Look{rgb(0x2C, 0x2C, 0x2C), 0, 0.5, rgb(0x20, 0x20, 0x20)} : Look{rgb(0xFC, 0xFC, 0xFC), 0, 0.4, rgb(0xF3, 0xF3, 0xF3)};
  }
  return dark ? Look{rgb(0x2C, 0x2C, 0x2C), 0.15, 0.96, rgb(0x2C, 0x2C, 0x2C)} : Look{rgb(0xFC, 0xFC, 0xFC), 0, 0.85, rgb(0xF9, 0xF9, 0xF9)};
}

winrt::Windows::UI::Color over(winrt::Windows::UI::Color top, winrt::Windows::UI::Color bottom) {
  const auto mix = [&](uint8_t a, uint8_t b) { return static_cast<uint8_t>(std::lround(a * (top.A / 255.0) + b * (1 - top.A / 255.0))); };
  return rgb(mix(top.R, bottom.R), mix(top.G, bottom.G), mix(top.B, bottom.B));
}

/**
 The XAML of the material: a layer (the panel's first child) holding the acrylic and, over it, the highlight an
 interactive view shows while pressed. Released with the view's other XAML on the UI thread.
 */
struct Glass {
  controls::Grid layer;
  controls::Border material;
  controls::Border highlight;
  media::AcrylicBrush brush;
  mux::UIElement owner{nullptr};
  winrt::Windows::Foundation::IInspectable pressedHandler{nullptr};
  /** One for each event that ends a press (kReleaseEvents), so the tests can tell which did. */
  std::array<winrt::Windows::Foundation::IInspectable, 4> releasedHandlers;
  bool interactive = false;
  bool pressed = false;
  double opacity = 1;
  /** For the tests: presses and releases seen, and the event of the last release. */
  size_t presses = 0;
  size_t releases = 0;
  const char* lastRelease = "";

  static std::array<mux::RoutedEvent, 4> releaseEvents() {
    return {mux::UIElement::PointerReleasedEvent(), mux::UIElement::PointerCanceledEvent(), mux::UIElement::PointerCaptureLostEvent(),
            mux::UIElement::PointerExitedEvent()};
  }
  static constexpr std::array<const char*, 4> kReleaseNames{"PointerReleased", "PointerCanceled", "PointerCaptureLost", "PointerExited"};

  ~Glass() {
    if (owner != nullptr) {
      owner.RemoveHandler(mux::UIElement::PointerPressedEvent(), pressedHandler);
      const auto events = releaseEvents();
      for (size_t index = 0; index < events.size(); ++index) {
        owner.RemoveHandler(events[index], releasedHandlers[index]);
      }
    }
  }

  void press(bool down, const char* release = "") {
    if (down == pressed || (down && !interactive)) {
      return;
    }
    pressed = down;
    if (down) {
      ++presses;
    } else {
      ++releases;
      lastRelease = release;
    }
    const bool animates = renderer::HybridAnimator::animationsEnabled();
    const winrt::Windows::Foundation::TimeSpan duration = std::chrono::milliseconds(static_cast<int64_t>(kPressSeconds * 1000));
    if (animates) {
      mux::Vector3Transition grow;
      grow.Duration(duration);
      layer.ScaleTransition(grow);
      mux::ScalarTransition fade;
      fade.Duration(duration);
      highlight.OpacityTransition(fade);
    } else {
      layer.ScaleTransition(nullptr);
      highlight.OpacityTransition(nullptr);
    }
    layer.CenterPoint({static_cast<float>(layer.ActualWidth() / 2), static_cast<float>(layer.ActualHeight() / 2), 0});
    const float scale = down ? kPressedScale : 1.0f;
    layer.Scale({scale, scale, 1});
    highlight.Opacity(down ? 1 : 0);
  }
};

Glass& glassOf(renderer::NativeElement& native) {
  return *static_cast<Glass*>(native.extension.get());
}

} // namespace

HybridNativeLiquidGlassView::HybridNativeLiquidGlassView() : WinView(Kind::Container) {
  auto glass = std::make_shared<Glass>();
  glass->material.Background(glass->brush);
  glass->highlight.Opacity(0);
  glass->highlight.IsHitTestVisible(false);
  glass->layer.Children().Append(glass->material);
  glass->layer.Children().Append(glass->highlight);
  glass->layer.IsHitTestVisible(false);
  mux::Automation::AutomationProperties::SetAccessibilityView(glass->layer, mux::Automation::Peers::AccessibilityView::Raw);
  auto& native = this->native();
  native.panel.Children().Append(glass->layer);
  winrt::get_self<winrt::NitroWin::implementation::NitroPanel>(native.panel)->layers.push_back({glass->layer, true, {}});
  // On the panel, with handled events too: a press on a child or one a gesture recognizer takes still presses the glass.
  Glass* raw = glass.get();
  glass->owner = native.panel;
  glass->pressedHandler = winrt::box_value(mux::Input::PointerEventHandler([raw](winrt::Windows::Foundation::IInspectable const&, mux::Input::PointerRoutedEventArgs const&) { raw->press(true); }));
  native.panel.AddHandler(mux::UIElement::PointerPressedEvent(), glass->pressedHandler, true);
  const auto events = Glass::releaseEvents();
  for (size_t index = 0; index < events.size(); ++index) {
    const char* name = Glass::kReleaseNames[index];
    glass->releasedHandlers[index] = winrt::box_value(
        mux::Input::PointerEventHandler([raw, name](winrt::Windows::Foundation::IInspectable const&, mux::Input::PointerRoutedEventArgs const&) { raw->press(false, name); }));
    native.panel.AddHandler(events[index], glass->releasedHandlers[index], true);
  }
  native.extension = std::move(glass);
  updateMaterial(false);
}

void HybridNativeLiquidGlassView::setEffect(LiquidGlassEffect effect) {
  _effect = effect;
  updateMaterial(true);
}

void HybridNativeLiquidGlassView::setInteractive(bool interactive) {
  _interactive = interactive;
  updateMaterial(true);
}

void HybridNativeLiquidGlassView::setTintColor(const std::optional<double>& tintColor) {
  _tintColor = tintColor;
  updateMaterial(true);
}

void HybridNativeLiquidGlassView::setColorScheme(LiquidGlassColorScheme colorScheme) {
  _colorScheme = colorScheme;
  updateMaterial(true);
}

void HybridNativeLiquidGlassView::themeChanged() {
  WinView::themeChanged();
  if (_colorScheme == LiquidGlassColorScheme::SYSTEM) {
    updateMaterial(false);
  }
}

void HybridNativeLiquidGlassView::updateMaterial(bool animate) {
  auto& glass = glassOf(native());
  const bool shown = _effect != LiquidGlassEffect::NONE;
  const double seconds = _animationDuration.value_or(kDefaultSeconds);
  // Only on screen: a view being created or off the tree takes its props at once, as on macOS.
  const bool animates = animate && _animated && std::isfinite(seconds) && seconds > 0 && renderer::HybridAnimator::animationsEnabled() &&
                        glass.layer.XamlRoot() != nullptr;
  const winrt::Windows::Foundation::TimeSpan duration = animates ? std::chrono::microseconds(static_cast<int64_t>(seconds * 1'000'000))
                                                                 : winrt::Windows::Foundation::TimeSpan{0};
  // The acrylic's own transition of its tint color, tint opacity and luminosity (500 ms unless set): over the same
  // duration as the fade, and none when not animated.
  glass.brush.TintTransitionDuration(duration);
  const bool dark = _colorScheme == LiquidGlassColorScheme::DARK || (_colorScheme == LiquidGlassColorScheme::SYSTEM && WinContext::isDark());
  if (shown) {
    // `none` keeps the last material while it fades out.
    const Look look = lookFor(_effect, dark);
    if (_tintColor.has_value()) {
      // The tint's own alpha scales how much of it there is; the luminosity layer follows the tint's brightness.
      const auto tint = renderer::toColor(*_tintColor);
      const double strength = tint.A / 255.0;
      glass.brush.TintColor(rgb(tint.R, tint.G, tint.B));
      glass.brush.TintOpacity((_effect == LiquidGlassEffect::CLEAR ? 0.45 : 0.75) * strength);
      glass.brush.TintLuminosityOpacity(nullptr);
      glass.brush.FallbackColor(over(tint, look.fallback));
    } else {
      glass.brush.TintColor(look.tint);
      glass.brush.TintOpacity(look.tintOpacity);
      glass.brush.TintLuminosityOpacity(look.luminosity);
      glass.brush.FallbackColor(look.fallback);
    }
    glass.highlight.Background(media::SolidColorBrush(dark ? winrt::Windows::UI::Color{0x1F, 0xFF, 0xFF, 0xFF} : winrt::Windows::UI::Color{0x66, 0xFF, 0xFF, 0xFF}));
  }
  glass.interactive = _interactive && shown;
  // Hit-testable only to take presses: a plain glass view passes the pointer on, as a view without recognizers does.
  glass.layer.IsHitTestVisible(glass.interactive);
  if (!glass.interactive) {
    glass.press(false, "the material went away");
  }
  const double opacity = shown ? 1 : 0;
  if (opacity != glass.opacity) {
    if (animates) {
      mux::ScalarTransition fade;
      fade.Duration(duration);
      glass.layer.OpacityTransition(fade);
    } else {
      glass.layer.OpacityTransition(nullptr);
    }
    glass.opacity = opacity;
    glass.layer.Opacity(opacity);
  }
}

void HybridNativeLiquidGlassView::setCornerRadius(double cornerRadius) {
  WinView::setCornerRadius(cornerRadius);
  updateShape();
}

void HybridNativeLiquidGlassView::setMaskedCorners(const std::vector<renderer::Corner>& maskedCorners) {
  WinView::setMaskedCorners(maskedCorners);
  updateShape();
}

void HybridNativeLiquidGlassView::setBorderWidth(const std::optional<double>& borderWidth) {
  WinView::setBorderWidth(borderWidth);
  updateShape();
}

void HybridNativeLiquidGlassView::frameChanged() {
  // The corner radius is capped for the view's size.
  updateShape();
}

void HybridNativeLiquidGlassView::updateShape() {
  auto& native = this->native();
  auto& glass = glassOf(native);
  // Inside the border, whose inner edge is rounded by the radius less the border's width.
  const auto border = native.surface.BorderThickness();
  const auto outer = native.surface.CornerRadius();
  const double inset = std::max({border.Left, border.Top, border.Right, border.Bottom});
  const auto inner = [inset](double radius) { return std::max(0.0, radius - inset); };
  const mux::CornerRadius radius{inner(outer.TopLeft), inner(outer.TopRight), inner(outer.BottomRight), inner(outer.BottomLeft)};
  glass.layer.Margin(border);
  glass.material.CornerRadius(radius);
  glass.highlight.CornerRadius(radius);
}

void HybridNativeLiquidGlassView::insertChildElement(uint32_t index, WinView& child) {
  // After the material layer.
  native().panel.Children().InsertAt(index + 1, child.native().element);
}

void HybridNativeLiquidGlassView::removeChildElement(uint32_t index, WinView&) {
  native().panel.Children().RemoveAt(index + 1);
}

HybridNativeLiquidGlassView::MaterialForTesting HybridNativeLiquidGlassView::materialForTesting() {
  auto& native = this->native();
  auto& glass = glassOf(native);
  const auto tint = glass.brush.TintColor();
  const auto luminosity = glass.brush.TintLuminosityOpacity();
  const auto fallback = glass.brush.FallbackColor();
  const auto children = native.panel.Children();
  return {
      glass.opacity,
      children.Size() > 0 && children.GetAt(0) == glass.layer,
      glass.layer.IsHitTestVisible(),
      (static_cast<uint32_t>(tint.R) << 24) | (static_cast<uint32_t>(tint.G) << 16) | (static_cast<uint32_t>(tint.B) << 8) | tint.A,
      glass.brush.TintOpacity(),
      luminosity == nullptr ? -1 : luminosity.Value(),
      glass.layer.OpacityTransition() != nullptr,
      glass.layer.Scale().x,
      glass.highlight.Opacity(),
      glass.material.CornerRadius().TopLeft,
      static_cast<double>(glass.brush.TintTransitionDuration().count()) / 10'000'000,
      (static_cast<uint32_t>(fallback.R) << 16) | (static_cast<uint32_t>(fallback.G) << 8) | fallback.B,
      glass.brush.AlwaysUseFallback(),
      glass.presses,
      glass.releases,
      glass.lastRelease,
  };
}

} // namespace margelo::nitro::glass
