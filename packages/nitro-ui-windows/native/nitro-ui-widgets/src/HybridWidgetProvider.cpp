#include <NitroWidgets/HybridWidgetProvider.hpp>
#include <map>

namespace margelo::nitro::widgets {
namespace {

std::map<std::string, std::shared_ptr<const WidgetCallbacks>>& registered() {
  static std::map<std::string, std::shared_ptr<const WidgetCallbacks>> callbacks;
  return callbacks;
}

} // namespace

std::shared_ptr<const WidgetCallbacks> WidgetCallbacks::find(const std::string& kind) {
  const auto found = registered().find(kind);
  return found == registered().end() ? nullptr : found->second;
}

void WidgetCallbacks::clear() {
  registered().clear();
}

HybridWidgetProvider::HybridWidgetProvider(const std::string& kind, const Callback<Promise<WidgetTimeline>(const WidgetContext&)>& timeline,
                                           const Callback<std::shared_ptr<swiftui::HybridSwiftUITreeSpec>(const WidgetContext&)>& placeholder,
                                           const Callback<std::vector<WidgetTimelineEntry>(const WidgetContext&)>& savedEntries)
    : _kind(kind) {
  registered()[kind] = std::make_shared<const WidgetCallbacks>(WidgetCallbacks{timeline, placeholder, savedEntries});
}

} // namespace margelo::nitro::widgets
