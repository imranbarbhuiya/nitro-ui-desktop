// What the native controls share: their XAML, and small helpers to build and tint it. UI thread only.
#pragma once

#include "NativeElement.hpp"
#include <NitroDesktop/ControlView.hpp>
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <initializer_list>
#include <span>
#include <utility>
#include <vector>

namespace margelo::nitro::desktop {

namespace mux = winrt::Microsoft::UI::Xaml;
namespace controls = mux::Controls;
namespace primitives = mux::Controls::Primitives;
namespace peers = mux::Automation::Peers;

/** The XAML of one control. Subclasses add their parts and event revokers. */
struct ControlParts {
  /** What fills the view: the control, or a panel of controls. */
  mux::FrameworkElement content{nullptr};
  mux::FrameworkElement::Loaded_revoker loaded;
  /** The controls inside that the Tab key left out since the view takes no input. */
  std::vector<winrt::weak_ref<controls::Control>> skipped;
  virtual ~ControlParts() = default;
};

template <typename Parts>
Parts& partsOf(ControlView& view) {
  return static_cast<Parts&>(*static_cast<ControlParts*>(view.native().extension.get()));
}

inline void reportError() {
  nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
}

/**
 A XAML event handler that calls `body(view, args)` while the view is alive. An error goes to the app's error handler,
 never into XAML's event dispatch.
 */
template <typename View, typename Body>
auto handler(View& view, Body body) {
  return [owner = view.handlerOwner(), body = std::move(body)](auto&&, auto&& args) {
    try {
      if (const auto shared = owner->lock()) {
        body(static_cast<View&>(*shared), args);
      }
    } catch (...) {
      reportError();
    }
  };
}

/** `handler` for the events of a change the user made: setting the control from JS raises them too. */
template <typename View, typename Body>
auto userHandler(View& view, Body body) {
  return handler(view, [body = std::move(body)](View& self, auto&& args) {
    if (!self.isApplying()) body(self, args);
  });
}

struct ControlMetrics {
  double height;
  double fontSize;
  /** Space at the left and right of a button's content. */
  double padding;
};
/** Windows has one size of each control, 32 points high, and a compact one of 24. The others extend those. */
ControlMetrics metricsFor(ControlSize size);
/** Sets the height and font size of a control with text. */
void applyMetrics(const controls::Control& control, const ControlMetrics& metrics);

mux::Controls::TextBlock textBlock(const std::string& text, double fontSize);
/** The Segoe Fluent icon closest to an SF Symbol, or nullptr when there is none. */
controls::FontIcon symbolIcon(const std::optional<std::string>& symbolName, double size);
/** An icon and a label beside it, or the one that is there. `fallback` stands in when neither is. */
mux::FrameworkElement labelContent(const std::string& label, const std::optional<std::string>& symbolName, double fontSize, const std::string& fallback = {});

/**
 Replaces theme brushes for `element` and what is inside it, or takes the replacement away for no color. The control
 reads them again at once.
 */
struct BrushOverride {
  std::initializer_list<const wchar_t*> keys;
  /** 0xRRGGBBAA. */
  std::optional<double> color;
};
void overrideBrushes(const mux::FrameworkElement& element, std::initializer_list<BrushOverride> overrides);
/** `color` as a control draws it under the pointer (0.9) or pressed (0.8). */
std::optional<double> faded(const std::optional<double>& color, double opacity);
/** Black or white, whichever reads better on `color`. */
std::optional<double> textColorOn(const std::optional<double>& color);

/** A style that sets brush properties to WinUI's own brushes, which follow the theme. */
mux::Style themeStyle(const wchar_t* targetType, std::initializer_list<std::pair<const wchar_t*, const wchar_t*>> brushes);

using ThemeColors = std::span<const std::pair<const wchar_t*, const wchar_t*>>;
/** Resources that draw the control brushes named first in WinUI's colors named second, which follow the theme. */
mux::ResourceDictionary themeResources(ThemeColors colors);
/** Resources that draw the control brushes named first in one color, 0xRRGGBBAA, but in high contrast in the user's colors. */
mux::ResourceDictionary colorResources(std::initializer_list<std::pair<const wchar_t*, double>> colors);
/** For `themeResources`: a button, or an unchecked toggle button, without a background until it is pointed at. */
ThemeColors subtleButton();
/** For `themeResources`: a button filled with the accent color. */
ThemeColors accentButton();
/** Makes a control look up its theme resources again, which WinUI does only when the theme changes. */
void refreshThemeResources(const mux::FrameworkElement& element);

/** The part of a control's template with this name, or nullptr before its template is applied. */
mux::DependencyObject templatePart(const mux::DependencyObject& parent, std::wstring_view name);

/** A JS number as an index below `count`, or nullopt. */
std::optional<size_t> indexFrom(double value, size_t count);

/** UIA_E_ELEMENTNOTENABLED and UIA_E_ELEMENTNOTAVAILABLE, whose header clashes with WinRT's. */
constexpr winrt::hresult kElementNotEnabled{static_cast<int32_t>(0x80040200)};
constexpr winrt::hresult kElementNotAvailable{static_cast<int32_t>(0x80040201)};

/** What UI Automation reads and sets of a control with a number. */
struct RangeSource {
  std::function<double()> value;
  std::function<double()> min;
  std::function<double()> max;
  std::function<double()> smallChange;
  std::function<double()> largeChange;
  std::function<bool()> isEnabled;
  std::function<void(double)> set;
};
mux::Automation::Provider::IRangeValueProvider rangeProvider(RangeSource source);

/** A panel that UI Automation sees as a group with a name, for controls made of several. With `range` it is a spinner. */
controls::Grid groupPanel(std::optional<RangeSource> range = std::nullopt);

} // namespace margelo::nitro::desktop
