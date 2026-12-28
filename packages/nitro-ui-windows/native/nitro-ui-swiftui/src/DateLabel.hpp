#pragma once
#include <NitroUISwiftUI/SwiftUIDateStyle.hpp>
#include <optional>
#include <string>

namespace margelo::nitro::swiftui {

struct DateLabel {
  std::wstring text;
  /** When the text next changes, in milliseconds since the Unix epoch. Unset for a style that does not count. */
  std::optional<double> changesAt;
};

/**
 `date` in the user's language. The counting styles are precise to the minute, because the Widgets Board redraws a whole
 picture for each change: a timer reads `24 min` where iOS shows `24:51`.
 */
DateLabel dateLabel(double date, SwiftUIDateStyle style, double now);

} // namespace margelo::nitro::swiftui
