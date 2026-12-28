#pragma once
#include <NitroModules/Promise.hpp>
#include <NitroWidgets/HybridWidgetsStub.hpp>
#include <NitroWidgets/PlacedWidget.hpp>
#include <NitroWidgets/WidgetFamily.hpp>
#include <optional>
#include <string>
#include <vector>

namespace margelo::nitro::widgets {

/**
 Shares data between the app and its widget provider, two processes of one executable, through files in the app's data
 folder. Only an app installed from its MSIX has widgets. Elsewhere data is kept and read the same way, reloads do
 nothing, and no widgets are placed.
 */
class HybridWidgets final : public HybridWidgetsStub {
public:
  HybridWidgets() = delete;
  static void reloadTimelines(const std::string& kind);
  static void reloadAllTimelines();
  static void saveTimeline(const std::string& kind, WidgetFamily family, const std::string& json);
  static std::optional<std::string> getSavedTimeline(const std::string& kind, WidgetFamily family);
  /** Always empty: the app and its widgets share data on Windows without an App Group. */
  static std::optional<std::string> getAppGroup();
  static void setData(const std::string& kind, const std::string& json);
  static std::optional<std::string> getData(const std::string& kind);
  static void removeData(const std::string& kind);
  static Promise<std::vector<PlacedWidget>> getPlacedWidgets();
};

} // namespace margelo::nitro::widgets
