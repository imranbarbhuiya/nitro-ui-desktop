#pragma once
#include <NitroUIRenderer/HybridContainerViewStub.hpp>
#include <NitroUIRenderer/WinView.hpp>

namespace margelo::nitro::renderer {

/** A NitroPanel with background, linear gradient, border and corner radius. Box shadows are not implemented yet. */
class HybridContainerView : public HybridContainerViewStub, public WinView {
public:
  HybridContainerView() : WinView(Kind::Container) {}

  void setBackgroundGradient(const LinearGradientOptions& gradient) override;
  void setBoxShadows(const std::vector<BoxShadowOptions>& shadows, const std::optional<bool>& renderEffectOnAndroid) override;

  const char* typeName() const override {
    return "ContainerView";
  }
};

} // namespace margelo::nitro::renderer
