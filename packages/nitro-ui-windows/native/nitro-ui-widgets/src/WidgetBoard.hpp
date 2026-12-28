// The Widgets Board: its sizes, the widgets on it, and the Adaptive Card a drawn widget is shown as.
#pragma once

#include <NitroUISwiftUI/TreePicture.hpp>
#include <NitroWidgets/WidgetContext.hpp>
#include <NitroWidgets/WidgetFamily.hpp>
#include <functional>
#include <optional>
#include <string>
#include <vector>
#include <winrt/Microsoft.Windows.Widgets.Providers.h>

namespace margelo::nitro::widgets::board {

namespace provider = winrt::Microsoft::Windows::Widgets::Providers;

/** The verb of a tap the provider handles itself, with `{"url": …}`, or no URL to open the app. */
constexpr const wchar_t* kOpenVerb = L"open";

struct Placed {
  winrt::hstring id;
  std::string kind;
  WidgetFamily family;
  bool active;
};

Placed placed(const provider::WidgetContext& context);
/** The app's widgets on the board. Throws winrt::hresult_error without a board. */
std::vector<Placed> placedWidgets();

/** The area a widget draws in, in points: below the board's title bar and inside its margins. */
WidgetSize contentSize(WidgetFamily family);
/** The whole widget, with its title bar and margins. */
WidgetSize boardSize(WidgetFamily family);
/** Where the content is in it. */
constexpr double kMargin = 16;
constexpr double kTitleBar = 34;
/** What a widget is told. As on Apple's platforms, the size includes the margins, 16 points on each side. */
WidgetContext context(WidgetFamily family, bool isPreview);

struct Card {
  std::string cardTemplate;
  std::string data;
  /** When a relative date in it next reads differently, in milliseconds since the Unix epoch. */
  std::optional<double> changesAt;
};

struct CardOptions {
  WidgetFamily family;
  /** The widget's declared background, or empty for the board's own. */
  std::string background;
  /** Where a tap leads, or empty for the app. */
  std::string url;
  bool redacted = false;
  double now = 0;
};

/** Draws `tree` for the board. Throws when Direct2D does. */
Card card(swiftui::HybridSwiftUITreeSpec& tree, const CardOptions& options);

} // namespace margelo::nitro::widgets::board
