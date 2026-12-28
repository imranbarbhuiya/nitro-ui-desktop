#pragma once
#include <NitroModules/Callback.hpp>
#include <NitroModules/Promise.hpp>
#include <NitroUISwiftUI/HybridSwiftUITreeSpec.hpp>
#include <NitroWidgets/HybridWidgetProviderStub.hpp>
#include <NitroWidgets/WidgetContext.hpp>
#include <NitroWidgets/WidgetTimeline.hpp>
#include <NitroWidgets/WidgetTimelineEntry.hpp>
#include <memory>
#include <string>
#include <vector>

namespace margelo::nitro::widgets {

/** The JavaScript functions of one widget. Call them on the UI thread. */
struct WidgetCallbacks {
  Callback<Promise<WidgetTimeline>(const WidgetContext&)> timeline;
  Callback<std::shared_ptr<swiftui::HybridSwiftUITreeSpec>(const WidgetContext&)> placeholder;
  Callback<std::vector<WidgetTimelineEntry>(const WidgetContext&)> savedEntries;

  /** The functions of the last provider created for `kind`, or null. UI thread. */
  static std::shared_ptr<const WidgetCallbacks> find(const std::string& kind);
  /** Lets go of every widget's functions, before the runtime they belong to goes away. UI thread. */
  static void clear();
};

/** Serves one widget kind to the Widgets Board. The widget bundle creates one per widget. */
class HybridWidgetProvider final : public HybridWidgetProviderStub {
public:
  HybridWidgetProvider(const std::string& kind, const Callback<Promise<WidgetTimeline>(const WidgetContext&)>& timeline,
                       const Callback<std::shared_ptr<swiftui::HybridSwiftUITreeSpec>(const WidgetContext&)>& placeholder,
                       const Callback<std::vector<WidgetTimelineEntry>(const WidgetContext&)>& savedEntries);

  std::string getKind() override {
    return _kind;
  }

private:
  std::string _kind;
};

} // namespace margelo::nitro::widgets
