#include "WinUI.hpp"
#include "ReloadSignal.hpp"
#include "WidgetBoard.hpp"
#include "WidgetStore.hpp"
#include <NitroWidgets/DeclaredWidgets.hpp>
#include <NitroWidgets/HybridWidgets.hpp>
#include <stdexcept>

namespace margelo::nitro::widgets {
namespace {

void requireApp(const char* call) {
  if (isProvider()) throw std::runtime_error(std::string("Widgets.") + call + " works only in the app. A widget can read the app's data but not change it.");
}

} // namespace

void HybridWidgets::reloadTimelines(const std::string& kind) {
  requestReload({kind});
}

void HybridWidgets::reloadAllTimelines() {
  std::vector<std::string> kinds;
  for (const auto& widget : declaredWidgets()) kinds.emplace_back(widget.kind);
  requestReload(std::move(kinds));
}

void HybridWidgets::saveTimeline(const std::string& kind, WidgetFamily family, const std::string& json) {
  store::write(store::timelineFile(kind, family), json);
}

std::optional<std::string> HybridWidgets::getSavedTimeline(const std::string& kind, WidgetFamily family) {
  return store::read(store::timelineFile(kind, family));
}

std::optional<std::string> HybridWidgets::getAppGroup() {
  return std::nullopt;
}

void HybridWidgets::setData(const std::string& kind, const std::string& json) {
  requireApp("setData");
  store::write(store::dataFile(kind), json);
  reloadTimelines(kind);
}

std::optional<std::string> HybridWidgets::getData(const std::string& kind) {
  return store::read(store::dataFile(kind));
}

void HybridWidgets::removeData(const std::string& kind) {
  requireApp("removeData");
  store::remove(store::dataFile(kind));
  reloadTimelines(kind);
}

Promise<std::vector<PlacedWidget>> HybridWidgets::getPlacedWidgets() {
  if (!store::isPackaged()) return Promise<std::vector<PlacedWidget>>::resolved({});
  return Promise<std::vector<PlacedWidget>>::async([] {
    const bool initialized = SUCCEEDED(CoInitializeEx(nullptr, COINIT_MULTITHREADED));
    std::vector<PlacedWidget> widgets;
    try {
      for (const auto& widget : board::placedWidgets()) widgets.emplace_back(widget.kind, widget.family);
    } catch (const winrt::hresult_error& error) {
      if (initialized) CoUninitialize();
      throw std::runtime_error("Could not ask the Widgets Board for the app's widgets: " + winrt::to_string(error.message()));
    }
    if (initialized) CoUninitialize();
    return widgets;
  });
}

} // namespace margelo::nitro::widgets
