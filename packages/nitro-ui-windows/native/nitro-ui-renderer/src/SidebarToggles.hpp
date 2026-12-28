// What the sidebar button of a window's toolbar shows and hides: the sidebar of a split view in that window.
#pragma once

#include "WinUI.hpp"
#include <algorithm>
#include <functional>
#include <utility>
#include <vector>

namespace margelo::nitro::renderer {

/** UI thread. The handlers hold their owners weakly; an entry goes once its element is gone. */
struct SidebarToggles {
  /** `toggle` returns whether it took the request. */
  static void add(const mux::FrameworkElement& element, std::function<bool()> toggle) {
    entries().emplace_back(winrt::make_weak(element), std::move(toggle));
  }

  /** Asks the split views in the window of `root`, the first one mounted first. */
  static bool toggle(const mux::XamlRoot& root) {
    auto& list = entries();
    std::erase_if(list, [](const auto& entry) { return entry.first.get() == nullptr; });
    for (const auto& [weak, handler] : std::vector(list)) {
      const auto element = weak.get();
      if (element != nullptr && element.IsLoaded() && element.XamlRoot() == root && handler()) return true;
    }
    return false;
  }

private:
  static std::vector<std::pair<winrt::weak_ref<mux::FrameworkElement>, std::function<bool()>>>& entries() {
    static std::vector<std::pair<winrt::weak_ref<mux::FrameworkElement>, std::function<bool()>>> list;
    return list;
  }
};

} // namespace margelo::nitro::renderer
