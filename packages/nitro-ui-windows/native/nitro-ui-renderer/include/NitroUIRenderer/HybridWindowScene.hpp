#pragma once
#include <NitroUIRenderer/HybridWindowSceneStub.hpp>
#include <NitroUIRenderer/HybridWindowSpec.hpp>
#include <memory>
#include <vector>

namespace margelo::nitro::renderer {

/** The scene `Application.registerRoot` hands to JS. One per launch; it lists the windows created for it. */
class HybridWindowScene final : public HybridWindowSceneStub {
public:
  HybridWindowScene() = default;
  std::vector<std::shared_ptr<HybridWindowSpec>> getWindows() override {
    std::vector<std::shared_ptr<HybridWindowSpec>> result;
    for (auto& weak : _windows) {
      if (auto window = weak.lock()) {
        result.push_back(window);
      }
    }
    return result;
  }
  void addWindow(const std::shared_ptr<HybridWindowSpec>& window) {
    _windows.push_back(window);
  }

private:
  std::vector<std::weak_ptr<HybridWindowSpec>> _windows;
};

} // namespace margelo::nitro::renderer
