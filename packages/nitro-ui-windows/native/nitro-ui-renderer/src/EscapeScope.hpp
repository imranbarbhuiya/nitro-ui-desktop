// Parts of a window that take Escape while keyboard focus is in them, before the app's key listeners, as an open sheet
// does: a split's sidebar over its detail.
#pragma once

#include "WinUI.hpp"
#include <algorithm>
#include <functional>
#include <utility>
#include <vector>

namespace margelo::nitro::renderer {

/** UI thread. The handlers hold their owners weakly; an entry goes once its element is gone. */
struct EscapeScope {
  /** While focus is in `element`, Escape calls `handler`, which returns whether it took the key. */
  static void add(const mux::UIElement& element, std::function<bool()> handler) {
    entries().emplace_back(winrt::make_weak(element), std::move(handler));
  }

  /** Escape pressed with `focused` focused: the handler of the nearest scope around it that takes it. */
  static bool handle(mux::DependencyObject focused) {
    auto& list = entries();
    std::erase_if(list, [](const auto& entry) { return entry.first.get() == nullptr; });
    for (auto node = std::move(focused); node != nullptr; node = mux::Media::VisualTreeHelper::GetParent(node)) {
      for (const auto& [weak, handler] : std::vector(list)) {
        if (weak.get() == node && handler()) {
          return true;
        }
      }
    }
    return false;
  }

private:
  static std::vector<std::pair<winrt::weak_ref<mux::UIElement>, std::function<bool()>>>& entries() {
    static std::vector<std::pair<winrt::weak_ref<mux::UIElement>, std::function<bool()>>> list;
    return list;
  }
};

} // namespace margelo::nitro::renderer
