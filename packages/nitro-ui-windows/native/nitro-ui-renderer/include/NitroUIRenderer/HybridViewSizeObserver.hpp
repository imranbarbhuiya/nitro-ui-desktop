#pragma once
#include <NitroUIRenderer/HybridViewSizeObserverStub.hpp>
#include <memory>

namespace margelo::nitro::renderer {

/** Tells JavaScript when layout changes a view's size (`useViewSize`). UI thread only. */
class HybridViewSizeObserver final : public HybridViewSizeObserverStub {
public:
  HybridViewSizeObserver() = delete;
  static ListenerSubscription subscribe(const std::shared_ptr<HybridViewSpec>& view, const Callback<void(const Size&)>& listener);
};

} // namespace margelo::nitro::renderer
