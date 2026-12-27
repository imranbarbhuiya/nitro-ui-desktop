#include "NativeElement.hpp"
#include <NitroUIRenderer/HybridViewSizeObserver.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <stdexcept>

namespace margelo::nitro::renderer {

ListenerSubscription HybridViewSizeObserver::subscribe(const std::shared_ptr<HybridViewSpec>& view, const Callback<void(const Size&)>& listener) {
  const auto target = std::dynamic_pointer_cast<WinView>(view);
  if (target == nullptr) {
    throw std::invalid_argument("ViewSizeObserver.subscribe needs a WinUI view.");
  }
  return target->addSizeListener(listener);
}

} // namespace margelo::nitro::renderer
