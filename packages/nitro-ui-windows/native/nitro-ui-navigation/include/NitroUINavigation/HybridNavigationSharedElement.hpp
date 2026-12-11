#pragma once
#include <NitroUINavigation/HybridNavigationSharedElementStub.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <optional>
#include <string>

namespace margelo::nitro::navigation {

/**
 One end of a shared element transition: a container around the view that moves. When a stack pushes a screen whose
 `sharedElementId` names a shared element on it and on the screen below (or pops such a screen), the destination's view
 moves and scales from where the source's was to its own place (HybridNavigationStack.hpp).
 */
class HybridNavigationSharedElement final : public HybridNavigationSharedElementStub, public renderer::WinView {
public:
  HybridNavigationSharedElement() : WinView(Kind::Container) {}

  std::optional<std::string> getSharedElementId() override {
    return _sharedElementId;
  }
  void setSharedElementId(const std::optional<std::string>& sharedElementId) override {
    _sharedElementId = sharedElementId;
  }
  const char* typeName() const override {
    return "NavigationSharedElement";
  }

  /** The shared element named `id` in `root`'s tree (`root` included), or null. */
  static HybridNavigationSharedElement* find(renderer::WinView& root, const std::string& id) {
    if (auto* element = dynamic_cast<HybridNavigationSharedElement*>(&root); element != nullptr && element->_sharedElementId == id) {
      return element;
    }
    for (const auto& child : root.children()) {
      if (auto* found = find(*child, id)) {
        return found;
      }
    }
    return nullptr;
  }

private:
  std::optional<std::string> _sharedElementId;
};

} // namespace margelo::nitro::navigation
