#include "NativeElement.hpp"
#include <NitroUIRenderer/HybridContainerView.hpp>

namespace margelo::nitro::renderer {

namespace media = mux::Media;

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
  if (!shadows.empty()) {
    windows::notImplemented("ContainerView.boxShadows");
  }
}

} // namespace margelo::nitro::renderer
